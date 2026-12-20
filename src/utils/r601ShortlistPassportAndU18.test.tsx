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
} from '../test/domTestHarness';
import { makeComponentPlayer } from '../test/componentFixtures';
import { CompareTrayProvider } from '../context/CompareTrayContext';
import { DEFAULT_CLUB_DNA_WEIGHTS } from './clubDnaWeightsSchema';
import type { RecruitmentTarget } from '../types/fmSave';
import type { ShortlistAuditSummary, ShortlistTargetAdvice } from './shortlistAdviceEngine';
import {
  EMPTY_SHORTLIST_ADVANCED_FILTERS,
  buildShortlistActiveFilterBadges,
  countActiveShortlistAdvancedFilters,
  findShortlistNearMisses,
  matchesShortlistAdvancedFilters,
  matchesShortlistSearch,
  normalizeShortlistSearchQuery,
  type ShortlistAdvancedFilters,
} from './shortlistFilterEngine';
import {
  createShortlistFilterPreset,
  loadShortlistFilterPresets,
  saveShortlistFilterPresets,
} from './shortlistFilterPresets';
import {
  normalizeShortlistFilterPresets,
  normalizeShortlistPassportFilter,
} from './shortlistFilterPresetsSchema';
import { attachBidRealismToShortlistAudit, estimateTargetBid } from './shortlistBidRealism';
import { buildShortlistAnalystBlock } from './shortlistAnalystContext';
import { ShortlistFilterDrawer } from '../components/recruitment/ShortlistFilterDrawer';
import { ShortlistView } from '../components/recruitment/ShortlistView';
import { ScoutTargetDetailModal } from '../components/ScoutTargetDetailModal';

function makeTarget(
  overrides: Partial<RecruitmentTarget> & { uid: number; name: string; primaryPosition: string },
): RecruitmentTarget {
  return {
    age: 22,
    nationality: 'England',
    currentClub: 'Bristol City',
    currentWagePw: 5_000,
    transferValue: 1_500_000,
    demandedWageEur: 6_000,
    contractExpiryMonths: 24,
    isFreeAgent: false,
    personality: 'Resolute',
    secondaryPositions: [],
    attributes: {
      passing: 14,
      vision: 14,
      firstTouch: 14,
      decisions: 13,
      stamina: 14,
      tackling: 12,
    },
    ...overrides,
  };
}

function makeAdvice(
  target: RecruitmentTarget,
  overrides: Partial<ShortlistTargetAdvice> = {},
): ShortlistTargetAdvice {
  return {
    target,
    syntheticPlayer: makeComponentPlayer({
      id: String(target.uid),
      uid: target.uid,
      name: target.name,
      position: target.primaryPosition,
      age: target.age ?? 22,
      nation: target.nationality,
      wagePw: target.currentWagePw ?? 5_000,
    }),
    bucketCode: 'ST',
    exactSlot: 'STC',
    tier: 'direct_xi_upgrade',
    tierLabel: 'Direct XI Upgrade',
    badgeTone: 'emerald',
    priorityScore: 86,
    isActionable: true,
    bestIpRole: 'Channel Forward',
    bestOopRole: 'Pressing Forward',
    ipRoleFitPct: 83,
    oopRoleFitPct: 78,
    dnaFitPct: 80,
    archetypeName: 'Box Striker',
    archetypeScore: 81,
    targetIncumbent: null,
    incumbentRoleLabel: 'First-Team Starter',
    comparison: null,
    footballDelta: 4.1,
    budget: {
      passesBudgetGate: true,
      dealRoute: 'cash_fee',
      estimatedFee: target.transferValue ?? 1_500_000,
      feeLabel: '£1.5M',
      expectedWagePw: target.currentWagePw ?? 5_000,
      netWeeklyWageDelta: -150,
      budgetSummary: 'Fits budget',
      whenViableNote: null,
    },
    willingness: {
      verdict: 'Likely',
      repDelta: 0,
      reasons: ['Good tactical fit'],
    },
    character: {
      modifier: 3,
      personalityLabel: target.personality ?? 'Resolute',
      positiveSignals: ['Resolute'],
      riskSignals: [],
      traitNotes: [],
      hasSeriousRedFlag: false,
    },
    matchedNeed: null,
    headline: 'Immediate upgrade up front',
    howFitsNow: 'Adds pace and finishing in transition.',
    howFitsFuture: 'Prime years ahead.',
    whyUpgradeOrHold: 'Stronger finishing and pressing.',
    dealStructureAdvice: 'Cash fee within remaining budget.',
    ...overrides,
  };
}

function makeAudit(items: ShortlistTargetAdvice[]): ShortlistAuditSummary {
  const byBucketCode: ShortlistAuditSummary['byBucketCode'] = {
    GK: [],
    RB: [],
    CB: [],
    LB: [],
    DM: [],
    CM: [],
    AM: [],
    W: [],
    ST: [],
  };
  for (const item of items) {
    byBucketCode[item.bucketCode].push(item);
  }
  return {
    items,
    directUpgrades: items.filter((i) => i.tier === 'direct_xi_upgrade'),
    gapFillersNow: items.filter((i) => i.tier === 'fills_gap_now'),
    cheaperBackups: items.filter((i) => i.tier === 'cheaper_squad_upgrade'),
    futureSuccessors: items.filter((i) => i.tier === 'future_succession'),
    budgetBlocked: items.filter((i) => i.tier === 'monitor_budget_blocked'),
    belowLevel: items.filter((i) => i.tier === 'below_squad_level'),
    actionableCount: items.filter((i) => i.isActionable).length,
    bySquadPlayerId: {},
    byBucketCode,
    loanViableTargets: items.filter((i) => i.budget.dealRoute === 'loan_option'),
  };
}

const ENGLAND_CTX = { managedClubCountry: 'England', gameDateIso: '2026-08-15' };

describe('R601 filter engine, presets, bid realism, and analyst context', () => {
  test('shortlistFilterEngine filters by passportFilter, hideForeignU18, dual nationality, and emits relax badges + near misses', () => {
    const foreignMinor = makeAdvice(
      makeTarget({
        uid: 7001,
        name: 'Gabriel Wonderkid',
        primaryPosition: 'ST',
        age: 17,
        birthDate: '2010-03-14',
        nationality: 'Brazil',
      }),
    );
    const dualEuAdult = makeAdvice(
      makeTarget({
        uid: 7002,
        name: 'Mateo Dual',
        primaryPosition: 'ST',
        age: 21,
        nationality: 'Argentina',
        secondNationality: 'Italy',
      }),
    );
    const domesticMinor = makeAdvice(
      makeTarget({
        uid: 7003,
        name: 'Harry Academy',
        primaryPosition: 'ST',
        age: 16,
        birthDate: '2010-05-01',
        nationality: 'England',
      }),
    );

    const roleFitMaps = {
      ipRoleFitByKey: new Map<string, number>(),
      oopRoleFitByKey: new Map<string, number>(),
    };

    // Dual nationality search & free-text nationality filter match secondNationality
    assert.equal(
      matchesShortlistSearch(dualEuAdult, 'Italy', normalizeShortlistSearchQuery('Italy')),
      true,
    );
    const italyTextFilters: ShortlistAdvancedFilters = {
      ...EMPTY_SHORTLIST_ADVANCED_FILTERS,
      nationality: 'italy',
    };
    assert.equal(
      matchesShortlistAdvancedFilters(dualEuAdult, italyTextFilters, roleFitMaps, ENGLAND_CTX),
      true,
    );

    // EU / EEA passport filter matches dual Argentina/Italy player
    const euFilters: ShortlistAdvancedFilters = {
      ...EMPTY_SHORTLIST_ADVANCED_FILTERS,
      passportFilter: 'EU_EEA',
    };
    assert.equal(
      matchesShortlistAdvancedFilters(dualEuAdult, euFilters, roleFitMaps, ENGLAND_CTX),
      true,
    );
    assert.equal(
      matchesShortlistAdvancedFilters(foreignMinor, euFilters, roleFitMaps, ENGLAND_CTX),
      false,
    );

    // hideForeignU18 hides foreign U18 but keeps domestic U18 and adults
    const hideU18Filters: ShortlistAdvancedFilters = {
      ...EMPTY_SHORTLIST_ADVANCED_FILTERS,
      hideForeignU18: true,
    };
    assert.equal(
      matchesShortlistAdvancedFilters(foreignMinor, hideU18Filters, roleFitMaps, ENGLAND_CTX),
      false,
    );
    assert.equal(
      matchesShortlistAdvancedFilters(domesticMinor, hideU18Filters, roleFitMaps, ENGLAND_CTX),
      true,
    );
    assert.equal(
      matchesShortlistAdvancedFilters(dualEuAdult, hideU18Filters, roleFitMaps, ENGLAND_CTX),
      true,
    );

    // Active filter count and relax badges
    const combined: ShortlistAdvancedFilters = {
      ...EMPTY_SHORTLIST_ADVANCED_FILTERS,
      passportFilter: 'DOMESTIC',
      hideForeignU18: true,
    };
    assert.equal(countActiveShortlistAdvancedFilters(combined), 2);
    const badges = buildShortlistActiveFilterBadges({
      posFilter: 'ALL',
      search: '',
      advancedFilters: combined,
    });
    assert.ok(badges.some((b) => b.relaxAction.kind === 'clear_passport_filter'));
    assert.ok(badges.some((b) => b.relaxAction.kind === 'clear_hide_foreign_u18'));

    // Near misses capture 1-miss passport and U18 exclusions
    const nearMisses = findShortlistNearMisses({
      allItems: [foreignMinor],
      matchedItems: [],
      tierFilter: 'ALL',
      posFilter: 'ALL',
      search: '',
      trackedTargets: [],
      advancedFilters: hideU18Filters,
      ipRoleFitByKey: new Map(),
      oopRoleFitByKey: new Map(),
      eligibilityContext: ENGLAND_CTX,
      limit: 3,
    });
    assert.equal(nearMisses.length, 1);
    assert.match(nearMisses[0].missedReasons[0], /Foreign U18/);
  });

  test('shortlistFilterPresetsSchema and presets round-trip passportFilter and hideForeignU18 cleanly', () => {
    assert.equal(normalizeShortlistPassportFilter('EU_EEA'), 'EU_EEA');
    assert.equal(normalizeShortlistPassportFilter('BOGUS'), 'ALL');

    // Legacy preset without passportFilter/hideForeignU18 normalizes safely
    const [legacy] = normalizeShortlistFilterPresets([
      {
        id: 'legacy-1',
        name: 'Legacy Preset',
        tierFilter: 'ALL',
        posFilter: 'ALL',
      },
    ]);
    assert.ok(legacy);
    assert.equal(legacy.passportFilter, 'ALL');
    assert.equal(legacy.hideForeignU18, false);

    // Create, save, and reload with passportFilter + hideForeignU18
    const store = new Map<string, string>();
    const fakeStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    } as Storage;

    const { preset, next } = createShortlistFilterPreset([], {
      name: 'EU Ready',
      tierFilter: 'ALL',
      posFilter: 'ST',
      ranges: EMPTY_SHORTLIST_ADVANCED_FILTERS.ranges,
      preferredFoot: 'ALL',
      nationality: '',
      passportFilter: 'EU_EEA',
      hideForeignU18: true,
      hasReleaseClause: false,
      signingRealism: 'ALL',
      ipRole: '',
      oopRole: '',
      roleMatchMode: 'fit',
      roleFitMinPct: 75,
      attributeRules: [],
    });
    assert.equal(preset.passportFilter, 'EU_EEA');
    assert.equal(preset.hideForeignU18, true);

    const saved = saveShortlistFilterPresets(next, fakeStorage);
    assert.equal(saved.ok, true);
    const reloaded = loadShortlistFilterPresets(fakeStorage);
    assert.equal(reloaded.length, 1);
    assert.equal(reloaded[0].passportFilter, 'EU_EEA');
    assert.equal(reloaded[0].hideForeignU18, true);
  });

  test('shortlistBidRealism attaches fifaMinorWarning and shortlistAnalystContext includes eligibility + join date', () => {
    const foreignMinor = makeAdvice(
      makeTarget({
        uid: 7101,
        name: 'Estevao Minor',
        primaryPosition: 'AMR',
        age: 17,
        birthDate: '2010-03-14',
        nationality: 'Brazil',
        secondNationality: 'Argentina',
      }),
    );
    const adultDual = makeAdvice(
      makeTarget({
        uid: 7102,
        name: 'Marco Dual',
        primaryPosition: 'CM',
        age: 22,
        nationality: 'Brazil',
        secondNationality: 'Italy',
      }),
    );

    const bid = estimateTargetBid(foreignMinor.target, {
      currencySymbol: '£',
      managedClubCountry: 'England',
      gameDateIso: '2026-08-15',
    });
    assert.match(bid.fifaMinorWarning ?? '', /FIFA Art\. 19/);
    assert.match(bid.fifaMinorWarning ?? '', /14 Mar 2028/);

    const adultBid = estimateTargetBid(adultDual.target, {
      currencySymbol: '£',
      managedClubCountry: 'England',
      gameDateIso: '2026-08-15',
    });
    assert.equal(adultBid.fifaMinorWarning, null);

    const audit = makeAudit([foreignMinor, adultDual]);

    const withBids = attachBidRealismToShortlistAudit(audit, {
      audit: {
        clubProfile: {
          balanceLabel: '£10M',
          wageComplianceLabel: '£50K/wk',
          isInDebt: false,
          balanceNum: 10_000_000,
        },
      } as never,
      managedClubCountry: 'England',
      gameDateIso: '2026-08-15',
    });
    assert.match(withBids.items[0].bidEstimate?.fifaMinorWarning ?? '', /14 Mar 2028/);
    assert.equal(withBids.items[1].bidEstimate?.fifaMinorWarning, null);

    const analystBlock = buildShortlistAnalystBlock({
      shortlistAudit: withBids,
      recruitmentCases: [],
      agentQuotes: {},
      managedClubCountry: 'England',
      gameDateIso: '2026-08-15',
    });
    assert.ok(analystBlock);
    assert.match(analystBlock.fullText, /Dual:Argentina/);
    assert.match(analystBlock.fullText, /ForeignU18\(Joins 14 Mar 2028\)/);
    assert.match(analystBlock.fullText, /Dual:Italy,EU\/EEA/);
  });
});

describe('R601 UI components: ShortlistFilterDrawer, ShortlistView, ScoutTargetDetailModal', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('ShortlistFilterDrawer renders Passport Eligibility segmented buttons, Hide Foreign U18 switch, Club Nation, and 44px/36px touch targets', () => {
    let selectedPassport = 'ALL';
    let hideU18 = false;

    render(
      <ShortlistFilterDrawer
        filtersOpen
        numericRanges={EMPTY_SHORTLIST_ADVANCED_FILTERS.ranges}
        setNumericRanges={() => {}}
        preferredFoot="ALL"
        setPreferredFoot={() => {}}
        nationalityFilter=""
        setNationalityFilter={() => {}}
        passportFilter="ALL"
        setPassportFilter={(next) => {
          selectedPassport = typeof next === 'function' ? next('ALL') : next;
        }}
        hideForeignU18={false}
        setHideForeignU18={(next) => {
          hideU18 = typeof next === 'function' ? next(false) : next;
        }}
        managedClubCountry="England"
        hasReleaseClauseOnly={false}
        setHasReleaseClauseOnly={() => {}}
        signingRealism="ALL"
        setSigningRealism={() => {}}
        ipRoleFilter="ALL"
        setIpRoleFilter={() => {}}
        oopRoleFilter="ALL"
        setOopRoleFilter={() => {}}
        roleMatchMode="fit"
        setRoleMatchMode={() => {}}
        roleFitMinPct={75}
        setRoleFitMinPct={() => {}}
        attributeRules={[]}
        setAttributeRules={() => {}}
        presets={[]}
        activePresetId={null}
        onApplyPreset={() => {}}
        onSavePreset={() => {}}
        onRenamePreset={() => {}}
        onDeletePreset={() => {}}
        hasAnyActiveFilter={false}
        onResetFilters={() => {}}
      />,
    );

    assert.ok(screen.getByText(/Club Nation:/i));
    assert.ok(screen.getByText('England'));
    const euButton = screen.getByRole('button', { name: 'EU / EEA' });
    assert.match(euButton.className, /min-h-\[44px\]/);
    assert.match(euButton.className, /desktop-shell:min-h-\[36px\]/);
    fireEvent.click(euButton);
    assert.equal(selectedPassport, 'EU_EEA');

    const switchBtn = screen.getByRole('switch', { name: /Hide Foreign U18/i });
    assert.equal(switchBtn.getAttribute('aria-checked'), 'false');
    assert.match(switchBtn.className, /min-h-\[44px\]/);
    fireEvent.click(switchBtn);
    assert.equal(hideU18, true);

    // Free-text Nationality input is preserved
    const natInput = screen.getByLabelText(/Nationality/i);
    assert.ok(natInput);
  });

  test('ShortlistView renders Foreign U18 join-date badge, FIFA warning, and hides/restores via Hide Foreign U18 toggle + active chip', () => {
    const foreignMinor = makeAdvice(
      makeTarget({
        uid: 8001,
        name: 'Vinicius Junior Prospect',
        primaryPosition: 'AML',
        age: 17,
        birthDate: '2010-03-14',
        nationality: 'Brazil',
      }),
    );
    const adultTarget = makeAdvice(
      makeTarget({
        uid: 8002,
        name: 'Liam Established',
        primaryPosition: 'ST',
        age: 24,
        nationality: 'England',
      }),
    );

    const shortlistAudit = makeAudit([foreignMinor, adultTarget]);

    render(
      <CompareTrayProvider>
        <ShortlistView
          shortlistAudit={shortlistAudit}
          clubName="Arsenal"
          players={[]}
          trackedTargets={[]}
          compareTrayTargets={[]}
          agentQuotes={{}}
          cases={[]}
          shortlists={[]}
          initialFiltersOpen={true}
          managedClubCountry="England"
          gameDateIso="2026-08-15"
          handleAskAnalystCompareShortlist={() => {}}
          handleOpenTargetCard={() => {}}
          setCompareTarget={() => {}}
          handleToggleTrack={() => {}}
          handleToggleCompareTray={() => {}}
        />
      </CompareTrayProvider>,
    );

    const getCardNames = () =>
      Array.from(harness.document.querySelectorAll('article h3 button')).map((el) =>
        el.textContent?.trim(),
      );

    assert.deepEqual(getCardNames(), ['Liam Established', 'Vinicius Junior Prospect']);

    // Foreign U18 badge and FIFA Art. 19 warning are visible
    assert.match(harness.document.body.textContent ?? '', /Foreign U18 · Joins 14 Mar 2028/);
    assert.match(harness.document.body.textContent ?? '', /FIFA Art\. 19.*14 Mar 2028/);

    // Toggle Hide Foreign U18 switch directly
    const switchBtn = harness.document.querySelector<HTMLButtonElement>('button[role="switch"]');
    assert.ok(switchBtn, 'Expected Hide Foreign U18 switch');
    fireEvent.click(switchBtn);

    assert.deepEqual(getCardNames(), ['Liam Established']);
    assert.match(harness.document.body.textContent ?? '', /Missed: Foreign U18: joins 14 Mar 2028/);

    // Click the 1-click "Show Foreign U18" near-miss relaxation CTA to restore the target
    const showForeignBtn = Array.from(
      harness.document.querySelectorAll<HTMLButtonElement>('button'),
    ).find((btn) => /Show Foreign U18/i.test(btn.textContent || ''));
    assert.ok(showForeignBtn, 'Expected Show Foreign U18 relaxation button in Near Misses');
    fireEvent.click(showForeignBtn);
    assert.deepEqual(getCardNames(), ['Liam Established', 'Vinicius Junior Prospect']);
  });

  test('ScoutTargetDetailModal displays dual nationality and FIFA Art. 19 minor warning', () => {
    const foreignMinor = makeAdvice(
      makeTarget({
        uid: 9001,
        name: 'Joao Prospect',
        primaryPosition: 'ST',
        age: 17,
        birthDate: '2010-03-14',
        nationality: 'Brazil',
        secondNationality: 'Uruguay',
      }),
    );

    render(
      <ScoutTargetDetailModal
        target={foreignMinor.target}
        shortlistAdvice={foreignMinor}
        managedClubCountry="England"
        gameDateIso="2026-08-15"
        squadPlayers={[]}
        agentQuote={null}
        clubDnaWeights={DEFAULT_CLUB_DNA_WEIGHTS}
        isTracked={false}
        onToggleTrack={() => {}}
        onClose={() => {}}
        onAskAnalyst={() => {}}
      />,
    );

    assert.ok(screen.getByText(/Brazil \/ Uruguay/));
    assert.ok(screen.getByText(/FIFA Art\. 19.*14 Mar 2028/));
  });
});
