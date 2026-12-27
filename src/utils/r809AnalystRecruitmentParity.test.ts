import test from 'node:test';
import assert from 'node:assert/strict';
import type { PlayerRecord } from '../types/fm27';
import { makeComponentSquad } from '../test/componentFixtures';
import type { RecruitmentTarget } from '../types/fmSave';
import type { HydratedSaveState } from './fmSaveHydrator';
import {
  buildLiveTacticalAnalystContext,
  buildLiveTacticalAnalystContextAsync,
  LIVE_ANALYST_SOFT_MAX_CHARS,
  MAX_LIVE_ANALYST_CONTEXT_CHARS,
} from './tacticalAnalystContext';
import {
  buildOfflineTacticalBriefing,
  buildOfflineTacticalBriefingAsync,
} from './offlineBriefingEngine';
import {
  buildShortlistAnalystBlock,
  detectShortlistQueryContext,
  isRawTargetExcludedByAgentQuote,
} from './shortlistAnalystContext';
import {
  buildAnalystWindowTransferPlan,
  evaluateAndEnrichAnalystShortlist,
  evaluateAndEnrichAnalystShortlistAsync,
  resolveAnalystBudgetLedger,
  resolveAnalystShortlistPool,
} from './analystRecruitmentHelpers';
import { buildSquadTransferAudit } from './transferAudit';
import { DNA_STORAGE_KEY } from './clubDnaEngine';
import { SHORTLIST_AGENT_QUOTES_KEY } from './shortlistAgentQuotes';
import type { StorageLike } from './browserStorage';

function createMemoryStorage(initial: Record<string, string> = {}): StorageLike & {
  readKeys: string[];
} {
  const map = new Map<string, string>(Object.entries(initial));
  const readKeys: string[] = [];
  return {
    readKeys,
    getItem(key: string): string | null {
      readKeys.push(key);
      return map.has(key) ? (map.get(key) ?? null) : null;
    },
    setItem(key: string, value: string): void {
      map.set(key, value);
    },
    removeItem(key: string): void {
      map.delete(key);
    },
  };
}

const BASE_PLAYER: PlayerRecord = makeComponentSquad()[0];

function makePlayer(overrides: Partial<PlayerRecord> & { id: string; name: string }): PlayerRecord {
  const { id, name, attributes, ...rest } = overrides;
  return {
    ...BASE_PLAYER,
    age: 25,
    position: 'MC',
    positionRatings: { MC: 20 },
    ability: 3.0,
    potential: 3.0,
    wagePw: 4000,
    expires: '30/06/2029',
    status: 'Starter',
    morale: 'Good',
    apps: '10',
    goals: 1,
    assists: 2,
    xG: 1.0,
    xA: 1.5,
    rating: 7.0,
    ipRole: 'Central Midfielder',
    oopRole: 'Pressing Central Midfielder',
    notes: '',
    squadUnit: 'First Team',
    ...rest,
    id,
    name,
    attributes: {
      pace: 13,
      acceleration: 13,
      stamina: 14,
      jumpingReach: 11,
      passing: 14,
      finishing: 11,
      tackling: 12,
      decisions: 13,
      workRate: 14,
      ...(attributes ?? {}),
    },
  };
}

function makeBaseSquad(): PlayerRecord[] {
  return [
    makePlayer({ id: 'gk1', name: 'Tom Keeper', position: 'GK', positionRatings: { GK: 20 } }),
    makePlayer({ id: 'dr1', name: 'Dan Right', position: 'DR', positionRatings: { DR: 20 } }),
    makePlayer({ id: 'dc1', name: 'Ben Centre', position: 'DC', positionRatings: { DC: 20 } }),
    makePlayer({ id: 'dc2', name: 'Sam Stopper', position: 'DC', positionRatings: { DC: 20 } }),
    makePlayer({ id: 'dl1', name: 'Leo Left', position: 'DL', positionRatings: { DL: 20 } }),
    makePlayer({ id: 'dm1', name: 'Max Anchor', position: 'DM', positionRatings: { DM: 20 } }),
    makePlayer({ id: 'mc1', name: 'Alfie Mid', position: 'MC', positionRatings: { MC: 20 } }),
    makePlayer({ id: 'mc2', name: 'Owen Box', position: 'MC', positionRatings: { MC: 20 } }),
    makePlayer({ id: 'amr1', name: 'Rory Wing', position: 'AMR', positionRatings: { AMR: 20 } }),
    makePlayer({
      id: 'aml1',
      name: 'Ageing Winger',
      position: 'AML',
      positionRatings: { AML: 20 },
      age: 34,
      ability: 2.0,
      expires: '31/12/2027',
    }),
    makePlayer({
      id: 'st1',
      name: 'Old Striker',
      position: 'ST',
      positionRatings: { ST: 20 },
      age: 33,
      ability: 2.0,
      expires: '31/01/2028',
    }),
  ];
}

function makeTarget(
  overrides: Partial<RecruitmentTarget> & { uid: number; name: string },
): RecruitmentTarget {
  const { uid, name, attributes, ...rest } = overrides;
  return {
    age: 22,
    nationality: 'England',
    primaryPosition: 'ST',
    currentClub: 'Bristol City',
    transferValue: 400_000,
    currentWagePw: 3_500,
    demandedWageEur: 3_500,
    contractExpiryMonths: 22,
    isFreeAgent: false,
    isLoanCandidate: false,
    personality: 'Resolute',
    ...rest,
    uid,
    name,
    attributes: {
      pace: 15,
      acceleration: 15,
      stamina: 15,
      jumpingReach: 13,
      passing: 14,
      finishing: 15,
      tackling: 10,
      decisions: 14,
      workRate: 15,
      ...(attributes ?? {}),
    },
  };
}

function makeHydratedSave(options: {
  currencySymbol?: '£' | '€' | '$';
  clubCountry?: string;
  clubReputation?: number;
  transferBudgetRemaining?: number;
  wageBudgetWeekly?: number;
  wagePayrollWeekly?: number;
  recruitmentTargets?: RecruitmentTarget[];
  agreedDeals?: NonNullable<HydratedSaveState['decodedPayload']>['agreedDeals'];
  activeTransferOffers?: NonNullable<HydratedSaveState['decodedPayload']>['activeTransferOffers'];
}): HydratedSaveState {
  const cs = options.currencySymbol ?? '£';
  const transferBudget = options.transferBudgetRemaining ?? 2_000_000;
  const wageBudget = options.wageBudgetWeekly ?? 80_000;
  const wagePayroll = options.wagePayrollWeekly ?? 44_000;
  return {
    clubName: 'Sheffield United',
    managerName: 'Test Manager',
    saveDate: '15/08/2027',
    balanceLabel: `${cs}4.50M`,
    canonicalBalanceNum: 4_500_000,
    wageComplianceLabel: `${cs}44.0K/wk / ${cs}80.0K/wk`,
    clubCountry: options.clubCountry ?? 'England',
    clubReputation: options.clubReputation ?? 6500,
    recruitmentTargets: options.recruitmentTargets ?? [],
    agreedDeals: options.agreedDeals,
    decodedPayload: {
      meta: {
        clubName: 'Sheffield United',
        managerName: 'Test Manager',
        gameDate: '15/08/2027',
        gameDateIso: '2027-08-15',
        clubCountry: options.clubCountry ?? 'England',
        clubReputation: options.clubReputation ?? 6500,
      },
      finances: {
        balance: 4_500_000,
        transferBudgetRemaining: transferBudget,
        wageBudgetWeekly: wageBudget,
        wagePayrollWeekly: wagePayroll,
      },
      recruitmentTargets: options.recruitmentTargets ?? [],
      agreedDeals: options.agreedDeals,
      activeTransferOffers: options.activeTransferOffers,
    },
  } as unknown as HydratedSaveState;
}

test('R809: live and offline Analysts reconcile post-deal budgets and pending bids identically', () => {
  const players = makeBaseSquad();
  const hydrated = makeHydratedSave({
    transferBudgetRemaining: 2_000_000,
    agreedDeals: [
      {
        playerUid: 9001,
        playerName: 'Agreed Incoming Mid',
        position: 'MC',
        age: 22,
        dealType: 'transfer',
        transferFee: 600_000,
        weeklyWage: 5_000,
        fromClub: 'Derby County',
        transferDate: '2027-09-01',
      },
    ],
    activeTransferOffers: [
      {
        id: 1,
        playerUid: 9002,
        playerName: 'Pending Bid Striker',
        direction: 'incoming',
        fee: 900_000,
        otherClubName: 'Norwich City',
        status: 'pending',
      },
    ],
  });

  const ledger = resolveAnalystBudgetLedger({
    decoded: hydrated.decodedPayload,
    hydratedFmSave: hydrated,
    players,
    priorSnapshots: [],
    clubName: 'Sheffield United',
    saveDate: '15/08/2027',
    currencySymbol: '£',
  });
  assert.equal(ledger.reconciledTransferBudgetRemaining, 1_400_000);
  assert.equal(ledger.pendingBidsTransferBudgetRemaining, 500_000);
  assert.ok(ledger.postDealLedgerLine);

  const liveCtx = buildLiveTacticalAnalystContext({
    clubName: 'Sheffield United',
    managerName: 'Test Manager',
    saveDate: '15/08/2027',
    nextFixture: 'Leeds (H)',
    leagueStandingSub: '3rd',
    wageSpend: '£44.0K/wk / £80.0K/wk',
    balance: '£4.50M',
    players,
    matches: [],
    hydratedFmSave: hydrated,
    staff: [],
    recruitmentCases: [],
    trackedTargets: [],
    importedScoutingTargets: [],
    priorSnapshots: [],
    userQuery: 'How are our finances and transfer budget looking?',
    storage: createMemoryStorage(),
  });

  const offlineRes = buildOfflineTacticalBriefing({
    clubName: 'Sheffield United',
    saveDate: '15/08/2027',
    nextFixture: 'Leeds (H)',
    leagueStandingSub: '3rd',
    wageSpend: '£44.0K/wk / £80.0K/wk',
    balance: '£4.50M',
    players,
    matches: [],
    hydratedFmSave: hydrated,
    priorSnapshots: [],
    userQuery: 'How are our club finances, cashflow, and wage budget looking?',
    storage: createMemoryStorage(),
  });

  assert.match(liveCtx, /£1\.40M/);
  assert.match(liveCtx, /£500K/);
  assert.match(offlineRes.analysisMarkdown, /Transfer Budget Remaining £1\.40M/);
  assert.match(offlineRes.analysisMarkdown, /After Pending Bids £500K/);
  assert.match(offlineRes.analysisMarkdown, /Post-Deal Budget Reconciliation/);
});

test('R809: offline Analyst merges all three shortlist sources and excludes not_for_sale targets with updated empty-shortlist copy', () => {
  const players = makeBaseSquad();
  const inGameTarget = makeTarget({ uid: 101, name: 'InGame Striker', primaryPosition: 'ST' });
  const trackedTarget = makeTarget({ uid: 102, name: 'Tracked Winger', primaryPosition: 'AML' });
  const importedTarget = makeTarget({ uid: 103, name: 'Imported Mid', primaryPosition: 'MC' });
  const notForSaleTarget = makeTarget({
    uid: 104,
    name: 'Untouchable Star',
    primaryPosition: 'ST',
    transferValue: 500_000,
    transferValueState: 'capped',
  });

  const storage = createMemoryStorage({
    [SHORTLIST_AGENT_QUOTES_KEY]: JSON.stringify({}),
  });

  const pool = resolveAnalystShortlistPool({
    inGameShortlist: [inGameTarget, notForSaleTarget],
    trackedTargets: [trackedTarget],
    importedScoutingTargets: [importedTarget],
    storedAgentQuotes: JSON.parse(storage.getItem(SHORTLIST_AGENT_QUOTES_KEY) || '{}'),
  });
  assert.equal(pool.effectiveShortlistTargets.length, 4);
  assert.equal(isRawTargetExcludedByAgentQuote(notForSaleTarget, pool.resolvedAgentQuotes), true);
  assert.equal(isRawTargetExcludedByAgentQuote(inGameTarget, pool.resolvedAgentQuotes), false);

  const hydrated = makeHydratedSave({
    recruitmentTargets: [inGameTarget, notForSaleTarget],
  });

  const offlineRes = buildOfflineTacticalBriefing({
    clubName: 'Sheffield United',
    saveDate: '15/08/2027',
    nextFixture: 'Leeds (H)',
    leagueStandingSub: '3rd',
    wageSpend: '£44.0K/wk / £80.0K/wk',
    balance: '£4.50M',
    players,
    matches: [],
    hydratedFmSave: hydrated,
    trackedTargets: [trackedTarget],
    importedScoutingTargets: [importedTarget],
    userQuery: 'Show my shortlist recommendations',
    storage,
  });

  assert.match(offlineRes.analysisMarkdown, /InGame Striker/);
  assert.match(offlineRes.analysisMarkdown, /Tracked Winger/);
  assert.match(offlineRes.analysisMarkdown, /Imported Mid/);
  assert.doesNotMatch(offlineRes.analysisMarkdown, /Untouchable Star/);

  // When every target is marked not_for_sale, empty-shortlist copy mentions Not For Sale.
  const allExcludedHydrated = makeHydratedSave({
    recruitmentTargets: [notForSaleTarget],
  });
  const emptyRes = buildOfflineTacticalBriefing({
    clubName: 'Sheffield United',
    saveDate: '15/08/2027',
    nextFixture: 'Leeds (H)',
    leagueStandingSub: '3rd',
    wageSpend: '£44.0K/wk / £80.0K/wk',
    balance: '£4.50M',
    players,
    matches: [],
    hydratedFmSave: allExcludedHydrated,
    userQuery: 'Show my shortlist recommendations',
    storage,
  });
  assert.match(
    emptyRes.analysisMarkdown,
    /All shortlisted targets are currently marked Not Interested, Not For Sale, or Dismissed\./,
  );
});

test('R809: live and offline Analysts emit bid/loan realism, realistic loan counts, and Window Transfer Plans with query-gated depth', () => {
  assert.equal(
    detectShortlistQueryContext('Build my window transfer plan').isShortlistFocused,
    true,
  );
  assert.equal(
    detectShortlistQueryContext('What opening bid and walk-away cap for targets?')
      .isShortlistFocused,
    true,
  );
  assert.equal(
    detectShortlistQueryContext('Which realistic loans should we pursue?').isShortlistFocused,
    true,
  );

  const players = makeBaseSquad();
  const realisticLoan = makeTarget({
    uid: 201,
    name: 'Realistic LoanWinger',
    primaryPosition: 'AML',
    isLoanCandidate: true,
    squadStatus: 'Loan Listed',
    currentClub: 'Arsenal',
    clubReputation: 8500,
    playerReputation: 6400,
    transferValue: 1_200_000,
    currentWagePw: 4_000,
  });
  const unavailableLoan = makeTarget({
    uid: 202,
    name: 'Unavailable StarLoan',
    primaryPosition: 'ST',
    isLoanCandidate: true,
    squadStatus: 'Star Player',
    currentClub: 'Chelsea',
    clubReputation: 9000,
    playerReputation: 8800,
    transferValue: 20_000_000,
    currentWagePw: 50_000,
  });
  const cashTarget = makeTarget({
    uid: 203,
    name: 'Cash BidStriker',
    primaryPosition: 'ST',
    currentClub: 'Coventry City',
    clubReputation: 5800,
    playerReputation: 5900,
    transferValue: 450_000,
    currentWagePw: 4_000,
  });
  const u24PreContract = makeTarget({
    uid: 204,
    name: 'Young TribunalMid',
    age: 21,
    primaryPosition: 'MC',
    nationality: 'England',
    currentClub: 'Plymouth Argyle',
    clubReputation: 5000,
    playerReputation: 5200,
    contractExpiryMonths: 10,
    transferValue: 300_000,
    currentWagePw: 2_500,
  });

  const hydrated = makeHydratedSave({
    transferBudgetRemaining: 2_500_000,
    recruitmentTargets: [realisticLoan, unavailableLoan, cashTarget, u24PreContract],
  });
  const storage = createMemoryStorage();

  // Live focused turn (window plan query -> P0 + full plan + realism tokens)
  const liveFocused = buildLiveTacticalAnalystContext({
    clubName: 'Sheffield United',
    managerName: 'Test Manager',
    saveDate: '15/08/2027',
    nextFixture: 'Leeds (H)',
    leagueStandingSub: '3rd',
    wageSpend: '£44.0K/wk / £80.0K/wk',
    balance: '£4.50M',
    players,
    matches: [],
    hydratedFmSave: hydrated,
    staff: [],
    recruitmentCases: [],
    trackedTargets: [],
    userQuery: 'Build our window transfer plan with bid realism and realistic loans',
    storage,
  });

  assert.match(liveFocused, /REALISTIC LOAN/);
  assert.match(liveFocused, /Loan:Realistic/);
  assert.match(liveFocused, /Will:(?:Likely|Possible|Unlikely)/);
  assert.match(liveFocused, /Bid:£/);
  assert.match(liveFocused, /Window Transfer Plan \(/);
  // Unavailable loan star must NOT be picked in the Window Transfer Plan
  const planLine = liveFocused
    .split('\n')
    .find((line) => line.startsWith('Window Transfer Plan ('));
  assert.ok(planLine, 'Expected focused Window Transfer Plan line');
  assert.doesNotMatch(planLine, /Unavailable StarLoan/);

  // Live non-focused turn (compact digest + within soft cap)
  const liveStandard = buildLiveTacticalAnalystContext({
    clubName: 'Sheffield United',
    managerName: 'Test Manager',
    saveDate: '15/08/2027',
    nextFixture: 'Leeds (H)',
    leagueStandingSub: '3rd',
    wageSpend: '£44.0K/wk / £80.0K/wk',
    balance: '£4.50M',
    players,
    matches: [],
    hydratedFmSave: hydrated,
    staff: [],
    recruitmentCases: [],
    trackedTargets: [],
    userQuery: 'How is our squad morale and match fitness?',
    storage,
  });
  assert.match(liveStandard, /Window Plan \(/);
  assert.ok(
    liveStandard.length <= LIVE_ANALYST_SOFT_MAX_CHARS,
    `Non-focused live context exceeded soft cap: ${liveStandard.length} > ${LIVE_ANALYST_SOFT_MAX_CHARS}`,
  );

  // Offline shortlist briefing
  const offlineShortlist = buildOfflineTacticalBriefing({
    clubName: 'Sheffield United',
    saveDate: '15/08/2027',
    nextFixture: 'Leeds (H)',
    leagueStandingSub: '3rd',
    wageSpend: '£44.0K/wk / £80.0K/wk',
    balance: '£4.50M',
    players,
    matches: [],
    hydratedFmSave: hydrated,
    userQuery: 'Build our window transfer plan with realistic loans',
    storage,
  });

  assert.match(offlineShortlist.analysisMarkdown, /realistic loan/i);
  assert.match(offlineShortlist.analysisMarkdown, /Loan: \*\*Realistic\*\*/);
  assert.match(offlineShortlist.analysisMarkdown, /Willingness:/);
  assert.match(offlineShortlist.analysisMarkdown, /Est\. Bid £/);
  assert.match(offlineShortlist.analysisMarkdown, /\*\*Window Transfer Plan \(/);
  const offlinePlanLine = offlineShortlist.analysisMarkdown
    .split('\n')
    .find((line) => line.includes('**Window Transfer Plan ('));
  assert.ok(offlinePlanLine);
  assert.doesNotMatch(offlinePlanLine, /Unavailable StarLoan/);
});

test('R809: preserves R470 zero Club DNA localStorage reads when shortlist is empty in both live and offline Analysts', () => {
  const players = makeBaseSquad();
  const hydrated = makeHydratedSave({ recruitmentTargets: [] });
  const liveStorage = createMemoryStorage({
    [DNA_STORAGE_KEY]: JSON.stringify({ pressing: 5, physical: 5, technical: 3, mentality: 3 }),
  });
  const offlineStorage = createMemoryStorage({
    [DNA_STORAGE_KEY]: JSON.stringify({ pressing: 5, physical: 5, technical: 3, mentality: 3 }),
  });

  buildLiveTacticalAnalystContext({
    clubName: 'Sheffield United',
    managerName: 'Test Manager',
    saveDate: '15/08/2027',
    nextFixture: 'Leeds (H)',
    leagueStandingSub: '3rd',
    wageSpend: '£44.0K/wk / £80.0K/wk',
    balance: '£4.50M',
    players,
    matches: [],
    hydratedFmSave: hydrated,
    staff: [],
    recruitmentCases: [],
    trackedTargets: [],
    importedScoutingTargets: [],
    userQuery: 'Review my shortlist and window transfer plan',
    storage: liveStorage,
  });

  buildOfflineTacticalBriefing({
    clubName: 'Sheffield United',
    saveDate: '15/08/2027',
    nextFixture: 'Leeds (H)',
    leagueStandingSub: '3rd',
    wageSpend: '£44.0K/wk / £80.0K/wk',
    balance: '£4.50M',
    players,
    matches: [],
    hydratedFmSave: hydrated,
    trackedTargets: [],
    importedScoutingTargets: [],
    userQuery: 'Review my shortlist and window transfer plan',
    storage: offlineStorage,
  });

  assert.equal(
    liveStorage.readKeys.includes(DNA_STORAGE_KEY),
    false,
    'R470: live Analyst must not read Club DNA storage when shortlist is empty',
  );
  assert.equal(
    offlineStorage.readKeys.includes(DNA_STORAGE_KEY),
    false,
    'R470: offline Analyst must not read Club DNA storage when shortlist is empty',
  );
});

test('R809: respects currency isolation (EUR) and maxFocusedChars / MAX_LIVE_ANALYST_CONTEXT_CHARS caps on dense saves', () => {
  const players = makeBaseSquad();
  const eurTargets: RecruitmentTarget[] = Array.from({ length: 48 }, (_, idx) =>
    makeTarget({
      uid: 500 + idx,
      name: `Euro Target ${idx + 1}`,
      primaryPosition: idx % 2 === 0 ? 'ST' : 'AML',
      currentClub: 'SC Freiburg',
      clubReputation: 5800,
      playerReputation: 5800,
      nationality: 'Germany',
      transferValue: 350_000 + idx * 10_000,
      currentWagePw: 3_000,
    }),
  );

  const hydrated = makeHydratedSave({
    currencySymbol: '€',
    clubCountry: 'Germany',
    transferBudgetRemaining: 2_200_000,
    recruitmentTargets: eurTargets,
  });
  const storage = createMemoryStorage();

  const audit = buildSquadTransferAudit(players, '15/08/2027', {
    balanceNum: 4_500_000,
    transferBudgetRemaining: 2_200_000,
    wageBudgetWeekly: 80_000,
    wagePayrollWeekly: 44_000,
    currencySymbol: '€',
  });
  const enriched = evaluateAndEnrichAnalystShortlist({
    shortlistTargets: eurTargets,
    squadPlayers: players,
    audit,
    transferBudgetRemaining: 2_200_000,
    managedClubReputation: 6500,
    managedClubCountry: 'Germany',
    gameDateIso: '2027-08-15',
  });
  const plan = buildAnalystWindowTransferPlan({
    audit,
    shortlistAudit: enriched,
    currencySymbol: '€',
  });
  const focusedBlock = buildShortlistAnalystBlock({
    shortlistAudit: enriched,
    recruitmentCases: [],
    userQuery: 'Show my shortlist and window transfer plan',
    currencySymbol: '€',
    managedClubCountry: 'Germany',
    gameDateIso: '2027-08-15',
    windowTransferPlan: plan,
  });

  assert.ok(
    focusedBlock.fullText.length <= 4200,
    `Focused shortlist block exceeded 4200 chars: ${focusedBlock.fullText.length}`,
  );
  assert.doesNotMatch(focusedBlock.fullText, /£/, 'EUR shortlist block must not leak £');
  assert.match(focusedBlock.fullText, /€/);

  const denseLiveFocused = buildLiveTacticalAnalystContext({
    clubName: 'SC Freiburg',
    managerName: 'Test Manager',
    saveDate: '15/08/2027',
    nextFixture: 'Mainz (H)',
    leagueStandingSub: '4th',
    wageSpend: '€44.0K/wk / €80.0K/wk',
    balance: '€4.50M',
    players,
    matches: [],
    hydratedFmSave: hydrated,
    staff: [],
    recruitmentCases: [],
    trackedTargets: [],
    userQuery: 'Build our window transfer plan',
    storage,
  });
  assert.ok(
    denseLiveFocused.length <= MAX_LIVE_ANALYST_CONTEXT_CHARS,
    `Dense focused live context exceeded cap: ${denseLiveFocused.length} > ${MAX_LIVE_ANALYST_CONTEXT_CHARS}`,
  );
  assert.doesNotMatch(denseLiveFocused, /£/, 'EUR live context must not leak £');

  const offlineEur = buildOfflineTacticalBriefing({
    clubName: 'SC Freiburg',
    saveDate: '15/08/2027',
    nextFixture: 'Mainz (H)',
    leagueStandingSub: '4th',
    wageSpend: '€44.0K/wk / €80.0K/wk',
    balance: '€4.50M',
    players,
    matches: [],
    hydratedFmSave: hydrated,
    userQuery: 'Build our window transfer plan',
    storage,
  });
  assert.doesNotMatch(offlineEur.analysisMarkdown, /£/, 'EUR offline briefing must not leak £');
  assert.match(offlineEur.analysisMarkdown, /€/);
});

test('R873: buildOfflineTacticalBriefingAsync and buildLiveTacticalAnalystContextAsync preserve exact sync parity and honor AbortSignal', async () => {
  const players = makeBaseSquad();
  const shortlistTargets: RecruitmentTarget[] = Array.from({ length: 12 }, (_, idx) =>
    makeTarget({
      uid: 873_500 + idx,
      name: `Async Parity Target ${idx}`,
      primaryPosition: idx % 2 === 0 ? 'ST' : 'AML',
      age: 22 + (idx % 5),
      transferValue: 800_000 + idx * 100_000,
      demandedWageEur: 4_500 + idx * 300,
    }),
  );
  const hydrated = makeHydratedSave({
    recruitmentTargets: shortlistTargets,
    transferBudgetRemaining: 6_000_000,
  });
  const storage = createMemoryStorage();

  const offlineInput = {
    clubName: 'KVV Zelzate',
    saveDate: '15/08/2027',
    nextFixture: 'Gent (H)',
    leagueStandingSub: '4th',
    wageSpend: '£44.0K/wk / £80.0K/wk',
    balance: '£4.50M',
    players,
    matches: [],
    hydratedFmSave: hydrated,
    userQuery: 'Show my shortlist striker upgrades',
    storage,
  };

  const syncOffline = buildOfflineTacticalBriefing(offlineInput);
  const asyncOffline = await buildOfflineTacticalBriefingAsync(offlineInput);
  assert.deepEqual(asyncOffline, syncOffline);

  // Non-shortlist intent fast path in buildOfflineTacticalBriefingAsync
  const nonShortlistInput = { ...offlineInput, userQuery: 'Pick my best XI' };
  const asyncNonShortlist = await buildOfflineTacticalBriefingAsync(nonShortlistInput);
  assert.deepEqual(asyncNonShortlist, buildOfflineTacticalBriefing(nonShortlistInput));

  // Pre-aborted signal returns null for offline and live async builders
  const preAborted = new AbortController();
  preAborted.abort();
  assert.equal(
    await buildOfflineTacticalBriefingAsync(offlineInput, { signal: preAborted.signal }),
    null,
  );

  const liveInput = {
    clubName: 'KVV Zelzate',
    managerName: 'Test Manager',
    saveDate: '15/08/2027',
    nextFixture: 'Gent (H)',
    leagueStandingSub: '4th',
    wageSpend: '£44.0K/wk / £80.0K/wk',
    balance: '£4.50M',
    players,
    matches: [],
    hydratedFmSave: hydrated,
    staff: [],
    recruitmentCases: [],
    trackedTargets: [],
    userQuery: 'Build our window transfer plan',
    storage,
  };

  assert.equal(
    await buildLiveTacticalAnalystContextAsync(liveInput, { signal: preAborted.signal }),
    null,
  );

  const syncLive = buildLiveTacticalAnalystContext(liveInput);
  const asyncLive = await buildLiveTacticalAnalystContextAsync(liveInput);
  assert.equal(asyncLive, syncLive);

  // Empty save fast path in buildLiveTacticalAnalystContextAsync
  const emptyLiveInput = {
    ...liveInput,
    players: [],
    hydratedFmSave: null,
  };
  assert.equal(
    await buildLiveTacticalAnalystContextAsync(emptyLiveInput),
    buildLiveTacticalAnalystContext(emptyLiveInput),
  );

  // Direct evaluateAndEnrichAnalystShortlistAsync pre-abort and empty pool parity
  const audit = buildSquadTransferAudit(players, '15/08/2027', {
    balanceNum: 4_500_000,
    transferBudgetRemaining: 6_000_000,
  });
  assert.equal(
    await evaluateAndEnrichAnalystShortlistAsync(
      { shortlistTargets, squadPlayers: players, audit },
      { signal: preAborted.signal },
    ),
    null,
  );
  const emptyAsync = await evaluateAndEnrichAnalystShortlistAsync({
    shortlistTargets: [],
    squadPlayers: players,
    audit,
  });
  assert.ok(emptyAsync);
  assert.equal(emptyAsync.items.length, 0);
});
