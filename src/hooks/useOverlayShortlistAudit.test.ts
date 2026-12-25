/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { createDomTestEnv, renderHook, type DomTestEnv } from '../testUtils/hookTestHarness';
import { makeComponentHydratedSave, makeComponentSquad } from '../test/componentFixtures';
import type { RecruitmentTarget } from '../types/fmSave';
import {
  useOverlayShortlistAudit,
  type UseOverlayShortlistAuditOptions,
} from './useOverlayShortlistAudit';

function makeCandidateTarget(overrides: Partial<RecruitmentTarget> = {}): RecruitmentTarget {
  return {
    uid: 8001,
    name: 'Lukas Target',
    age: 22,
    nationality: 'Belgium',
    primaryPosition: 'ST (C)',
    currentClub: 'KRC Genk',
    currentWagePw: 1200,
    transferValue: 400_000,
    expires: '30/06/2028',
    isFreeAgent: false,
    contractExpiryMonths: 15,
    demandedWageEur: 1200,
    personality: 'Resolute',
    attributes: makeComponentSquad()[0].attributes,
    ...overrides,
  };
}

describe('useOverlayShortlistAudit', () => {
  let env: DomTestEnv;

  beforeEach(() => {
    env = createDomTestEnv({ width: 1280, height: 800 });
  });

  afterEach(() => {
    env.cleanup();
  });

  test('returns null when initially disabled or when players/candidateTargets are empty, and retains last summary when toggled off', async () => {
    const players = makeComponentSquad();
    const candidateTargets = [makeCandidateTarget()];
    const hydratedFmSave = makeComponentHydratedSave({ updatedSquad: players });

    const { result, rerender, act } = renderHook(
      (props: UseOverlayShortlistAuditOptions) => useOverlayShortlistAudit(props),
      {
        env,
        initialProps: {
          enabled: false,
          players,
          candidateTargets,
          hydratedFmSave,
          liveLastMatchTactic: null,
          saveDate: '14/03/2027',
        },
      },
    );

    assert.equal(result.current, null);

    // Enable and await dynamic imports deterministically (cold tsx runners may need >1 microtask turn)
    await act(async () => {
      rerender({
        enabled: true,
        players,
        candidateTargets,
        hydratedFmSave,
        liveLastMatchTactic: null,
        saveDate: '14/03/2027',
      });
      await Promise.all([
        import('../utils/transferAudit'),
        import('../utils/shortlistAdviceEngine'),
        import('../utils/clubDnaEngine'),
      ]);
      await env.flushMicrotasks(12);
    });

    assert.equal(result.current !== null, true);
    const computed = result.current!;
    assert.equal(computed.items.length, 1);

    // Toggle disabled -> retains last computed summary so reopening overlay avoids redundant re-audit
    rerender({
      enabled: false,
      players,
      candidateTargets,
      hydratedFmSave,
      liveLastMatchTactic: null,
      saveDate: '14/03/2027',
    });
    assert.equal(result.current, computed);

    // Enabled with empty candidateTargets clears to null
    rerender({
      enabled: true,
      players,
      candidateTargets: [],
      hydratedFmSave,
      liveLastMatchTactic: null,
      saveDate: '14/03/2027',
    });
    assert.equal(result.current, null);
  });

  test('evaluates shortlist with decoded finances, canonicalBalanceNum-only fallback, and null hydratedFmSave', async () => {
    const players = makeComponentSquad();
    const candidateTargets = [makeCandidateTarget({ uid: 8002, name: 'Senne Finance' })];

    // 1. With decodedPayload.finances + financialRunway
    const baseSave = makeComponentHydratedSave({ updatedSquad: players });
    const withDecodedFinances = {
      ...baseSave,
      canonicalBalanceNum: null,
      financialRunway: {
        currentBalance: 1_500_000,
        monthlyBurnRate: 15_000,
        runwayMonths: 24,
        status: 'Healthy' as const,
      },
      decodedPayload: {
        ...baseSave.decodedPayload!,
        finances: {
          month: 'March 2027',
          balance: 1_500_000,
          wagePayrollWeekly: 18_000,
          wageBudgetWeekly: 22_000,
          transferBudgetRemaining: 600_000,
        },
      },
    };

    const { result, rerender, act } = renderHook<
      ReturnType<typeof useOverlayShortlistAudit>,
      UseOverlayShortlistAuditOptions
    >((props) => useOverlayShortlistAudit(props), {
      env,
      initialProps: {
        enabled: true,
        players,
        candidateTargets,
        hydratedFmSave: withDecodedFinances,
        liveLastMatchTactic: null,
        saveDate: '14/03/2027',
      },
    });

    await act(async () => {
      await env.flushMicrotasks(12);
    });
    assert.equal(result.current !== null, true);
    assert.equal(result.current!.items[0].target.uid, 8002);

    // 2. With hydratedFmSave: null (finances undefined fallback)
    await act(async () => {
      rerender({
        enabled: true,
        players,
        candidateTargets: [makeCandidateTarget({ uid: 8003, name: 'No Save Target' })],
        hydratedFmSave: null,
        liveLastMatchTactic: null,
        saveDate: '14/03/2027',
        storage: null,
      });
      await env.flushMicrotasks(12);
    });
    assert.equal(result.current !== null, true);
    assert.equal(result.current!.items[0].target.uid, 8003);
  });

  test('R751: stabilizes quoted RecruitmentTarget identity across re-runs so targetAdviceCache hits', async () => {
    const players = makeComponentSquad();
    const baseTarget = makeCandidateTarget({
      uid: 8010,
      name: 'Quoted Target',
      demandedWageEur: 1200,
      transferValue: 400_000,
    });
    const hydratedFmSave = makeComponentHydratedSave({ updatedSquad: players });
    const initialQuotes = {
      '8010': {
        targetUid: 8010,
        dealType: 'permanent' as const,
        quotedFee: 250_000,
        quotedWagePw: 2_500,
        interest: 'interested' as const,
        updatedAt: '2026-12-23T00:00:00Z',
      },
    };

    const { result, rerender, act } = renderHook(
      (props: UseOverlayShortlistAuditOptions) => useOverlayShortlistAudit(props),
      {
        env,
        initialProps: {
          enabled: true,
          players,
          candidateTargets: [baseTarget],
          hydratedFmSave,
          liveLastMatchTactic: null,
          saveDate: '14/03/2027',
          agentQuotes: initialQuotes,
        },
      },
    );

    await act(async () => {
      await env.flushMicrotasks(12);
    });
    assert.ok(result.current);
    const firstAdvice = result.current!.items[0];
    assert.equal(firstAdvice.target.demandedWageEur, 2_500);
    assert.equal(firstAdvice.target.transferValue, 250_000);

    // Re-run with a new agentQuotes map object containing identical quote fields -> must hit WeakMap cache
    await act(async () => {
      rerender({
        enabled: true,
        players,
        candidateTargets: [baseTarget],
        hydratedFmSave,
        liveLastMatchTactic: null,
        saveDate: '14/03/2027',
        agentQuotes: {
          '8010': { ...initialQuotes['8010'] },
        },
      });
      await env.flushMicrotasks(12);
    });
    assert.ok(result.current);
    const secondAdvice = result.current!.items[0];
    assert.equal(secondAdvice.target, firstAdvice.target);
    assert.equal(secondAdvice, firstAdvice);

    // Updating a quote value produces a fresh quoted target and fresh advice
    await act(async () => {
      rerender({
        enabled: true,
        players,
        candidateTargets: [baseTarget],
        hydratedFmSave,
        liveLastMatchTactic: null,
        saveDate: '14/03/2027',
        agentQuotes: {
          '8010': {
            ...initialQuotes['8010'],
            quotedWagePw: 4_800,
          },
        },
      });
      await env.flushMicrotasks(12);
    });
    assert.ok(result.current);
    const thirdAdvice = result.current!.items[0];
    assert.notEqual(thirdAdvice.target, firstAdvice.target);
    assert.equal(thirdAdvice.target.demandedWageEur, 4_800);
  });

  test('cancels in-flight dynamic import cleanly on unmount without updating state', async () => {
    const players = makeComponentSquad();
    const candidateTargets = [makeCandidateTarget({ uid: 8004, name: 'Unmount Guard' })];
    const hydratedFmSave = makeComponentHydratedSave({ updatedSquad: players });

    const { result, unmount, act } = renderHook(
      (props: UseOverlayShortlistAuditOptions) => useOverlayShortlistAudit(props),
      {
        env,
        initialProps: {
          enabled: true,
          players,
          candidateTargets,
          hydratedFmSave,
          liveLastMatchTactic: null,
          saveDate: '14/03/2027',
        },
      },
    );

    // Unmount immediately before dynamic import promise chain resolves
    unmount();

    await act(async () => {
      await env.flushMicrotasks(12);
    });

    assert.equal(result.current, null);
  });

  test('R756: resolves canonical club:<slug> and club-uid:<uid> keys and recomputes immediately on same-tab role weight updates', async () => {
    const { createMemoryStorage } = await import('../utils/browserStorage');
    const { writeRoleWeightProfilesStore } = await import('../utils/roleWeightProfilesSchema');

    const players = makeComponentSquad();
    const target = makeCandidateTarget({
      uid: 8050,
      name: 'Role Weight Target',
      primaryPosition: 'ST (C)',
      attributes: {
        ...makeComponentSquad()[0].attributes,
        finishing: 19,
        pace: 18,
        marking: 2,
        tackling: 2,
        positioning: 2,
      },
    });
    const baseSave = makeComponentHydratedSave({ updatedSquad: players });
    const namedSave = {
      ...baseSave,
      decodedPayload: {
        ...baseSave.decodedPayload!,
        meta: {
          ...baseSave.decodedPayload!.meta,
          clubName: 'KVV Zelzate',
          clubUid: 42,
        },
      },
    };
    const storage = createMemoryStorage();

    // Seed custom role weight profile under canonical club:kvv-zelzate key
    writeRoleWeightProfilesStore(
      {
        version: 1,
        clubs: {
          'club:kvv-zelzate': {
            activeProfileId: 'p1',
            profiles: [
              {
                id: 'p1',
                name: 'Defensive Striker Test',
                updatedAt: '2026-12-24T00:00:00Z',
                roles: {
                  'in::Centre Forward': { marking: 5, tackling: 5, positioning: 5 },
                  'in::Channel Forward': { marking: 5, tackling: 5, positioning: 5 },
                  'in::Poacher': { marking: 5, tackling: 5, positioning: 5 },
                  'in::Deep-Lying Forward': { marking: 5, tackling: 5, positioning: 5 },
                  'in::Target Forward': { marking: 5, tackling: 5, positioning: 5 },
                  'in::False Nine': { marking: 5, tackling: 5, positioning: 5 },
                },
              },
            ],
          },
        },
      },
      storage,
    );

    const { result, rerender, act } = renderHook(
      (props: UseOverlayShortlistAuditOptions) => useOverlayShortlistAudit(props),
      {
        env,
        initialProps: {
          enabled: true,
          players,
          candidateTargets: [target],
          hydratedFmSave: namedSave,
          liveLastMatchTactic: null,
          saveDate: '14/03/2027',
          storage,
        },
      },
    );

    await act(async () => {
      await env.flushMicrotasks(16);
    });
    assert.ok(result.current, 'Expected initial audit summary');
    const customFit = result.current!.items[0].ipRoleFitPct;

    // Now update the same-tab store to emphasize finishing/pace instead of marking/tackling
    await act(async () => {
      writeRoleWeightProfilesStore(
        {
          version: 1,
          clubs: {
            'club:kvv-zelzate': {
              activeProfileId: 'p1',
              profiles: [
                {
                  id: 'p1',
                  name: 'Attacking Striker Test',
                  updatedAt: '2026-12-24T00:01:00Z',
                  roles: {
                    'in::Centre Forward': { finishing: 5, pace: 5 },
                    'in::Channel Forward': { finishing: 5, pace: 5 },
                    'in::Poacher': { finishing: 5, pace: 5 },
                    'in::Deep-Lying Forward': { finishing: 5, pace: 5 },
                    'in::Target Forward': { finishing: 5, pace: 5 },
                    'in::False Nine': { finishing: 5, pace: 5 },
                  },
                },
              ],
            },
          },
        },
        storage,
      );
      await env.flushMicrotasks(16);
    });
    assert.ok(result.current);
    const attackingFit = result.current!.items[0].ipRoleFitPct;
    assert.ok(
      attackingFit > customFit,
      `Expected same-tab custom role weight update to raise fit (${attackingFit} > ${customFit})`,
    );

    // Numeric club-uid fallback when clubName is empty
    const uidOnlySave = {
      ...baseSave,
      decodedPayload: {
        ...baseSave.decodedPayload!,
        meta: {
          ...baseSave.decodedPayload!.meta,
          clubName: '',
          clubUid: 9876,
        },
      },
    };
    await act(async () => {
      writeRoleWeightProfilesStore(
        {
          version: 1,
          clubs: {
            'club-uid:9876': {
              activeProfileId: 'p-uid',
              profiles: [
                {
                  id: 'p-uid',
                  name: 'UID Key Profile',
                  updatedAt: '2026-12-24T00:02:00Z',
                  roles: {
                    'in::Centre Forward': { marking: 5, tackling: 5, positioning: 5 },
                    'in::Channel Forward': { marking: 5, tackling: 5, positioning: 5 },
                    'in::Poacher': { marking: 5, tackling: 5, positioning: 5 },
                    'in::Deep-Lying Forward': { marking: 5, tackling: 5, positioning: 5 },
                    'in::Target Forward': { marking: 5, tackling: 5, positioning: 5 },
                    'in::False Nine': { marking: 5, tackling: 5, positioning: 5 },
                  },
                },
              ],
            },
          },
        },
        storage,
      );
      rerender({
        enabled: true,
        players,
        candidateTargets: [target],
        hydratedFmSave: uidOnlySave,
        liveLastMatchTactic: null,
        saveDate: '14/03/2027',
        storage,
      });
      await env.flushMicrotasks(16);
    });
    assert.ok(result.current);
    assert.equal(result.current!.items[0].ipRoleFitPct, customFit);
  });

  test('R756: catches dynamic import rejections cleanly without unhandled promise rejections', async () => {
    const players = makeComponentSquad();
    const candidateTargets = [makeCandidateTarget({ uid: 8060, name: 'Offline Chunk Target' })];
    const hydratedFmSave = makeComponentHydratedSave({ updatedSquad: players });

    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);

    const warnMessages: unknown[][] = [];
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warnMessages.push(args);
    };

    try {
      const { result, act } = renderHook(
        (props: UseOverlayShortlistAuditOptions) => useOverlayShortlistAudit(props),
        {
          env,
          initialProps: {
            enabled: true,
            players,
            candidateTargets,
            hydratedFmSave,
            liveLastMatchTactic: null,
            saveDate: '14/03/2027',
            loadModules: () => Promise.reject(new Error('ChunkLoadError: offline')),
          },
        },
      );

      await act(async () => {
        await env.flushMicrotasks(12);
      });

      assert.equal(result.current, null);
      assert.equal(
        unhandled.length,
        0,
        'Must not emit unhandledRejection when dynamic import fails',
      );
      assert.ok(
        warnMessages.some((args) =>
          String(args[0] ?? '').includes('[useOverlayShortlistAudit] Failed to load'),
        ),
        'Expected concise console.warn on dynamic import rejection',
      );
    } finally {
      console.warn = origWarn;
      process.off('unhandledRejection', onUnhandled);
    }
  });

  test('R805: propagates EUR and USD currencySymbol across fees, budgets, and bids including empty-finance saves', async () => {
    const players = makeComponentSquad();
    const candidateTargets = [
      makeCandidateTarget({
        uid: 8081,
        name: 'Currency Parity Target',
        transferValue: 500_000,
        demandedWageEur: 2_000,
        contractExpiryMonths: 18,
      }),
    ];
    const baseSave = makeComponentHydratedSave({ updatedSquad: players });
    const emptyFinanceEurSave = {
      ...baseSave,
      balanceLabel: '--',
      wageComplianceLabel: '--',
      canonicalBalanceNum: null,
      decodedPayload: baseSave.decodedPayload
        ? {
            ...baseSave.decodedPayload,
            finances: null,
          }
        : undefined,
    };

    const { result, rerender, act } = renderHook(
      (props: UseOverlayShortlistAuditOptions) => useOverlayShortlistAudit(props),
      {
        env,
        initialProps: {
          enabled: true,
          players,
          candidateTargets,
          hydratedFmSave: emptyFinanceEurSave,
          liveLastMatchTactic: null,
          saveDate: '14/03/2027',
          currencySymbol: '€',
        },
      },
    );

    await act(async () => {
      await env.flushMicrotasks(12);
    });

    assert.ok(result.current);
    const eurItem = result.current!.items[0];
    assert.ok(
      eurItem.budget.feeLabel.includes('€'),
      `Expected € in feeLabel: ${eurItem.budget.feeLabel}`,
    );
    assert.equal(eurItem.budget.feeLabel.includes('£'), false);
    assert.ok(
      eurItem.budget.budgetSummary.includes('€') || eurItem.budget.feeLabel.includes('€'),
      `Expected € in budgetSummary: ${eurItem.budget.budgetSummary}`,
    );
    assert.equal(eurItem.budget.budgetSummary.includes('£'), false);
    assert.ok(
      eurItem.bidEstimate?.askingRangeLabel?.includes('€'),
      `Expected € in askingRangeLabel: ${eurItem.bidEstimate?.askingRangeLabel}`,
    );
    assert.equal(eurItem.bidEstimate?.askingRangeLabel?.includes('£'), false);

    // Switching to USD with null hydratedFmSave must re-evaluate and format in $
    await act(async () => {
      rerender({
        enabled: true,
        players,
        candidateTargets,
        hydratedFmSave: null,
        liveLastMatchTactic: null,
        saveDate: '14/03/2027',
        currencySymbol: '$',
        storage: null,
      });
      await env.flushMicrotasks(12);
    });

    assert.ok(result.current);
    const usdItem = result.current!.items[0];
    assert.ok(
      usdItem.budget.feeLabel.includes('$'),
      `Expected $ in feeLabel: ${usdItem.budget.feeLabel}`,
    );
    assert.equal(usdItem.budget.feeLabel.includes('£'), false);
    assert.equal(usdItem.budget.feeLabel.includes('€'), false);
    assert.ok(
      usdItem.bidEstimate?.askingRangeLabel?.includes('$'),
      `Expected $ in askingRangeLabel: ${usdItem.bidEstimate?.askingRangeLabel}`,
    );
    assert.equal(usdItem.bidEstimate?.askingRangeLabel?.includes('£'), false);
  });
});
