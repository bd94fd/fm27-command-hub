import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { PlayerRecord, StaffRecord } from '../types/fm27';
import type { PatchCompatibilitySummary, RecruitmentTarget } from '../types/fmSave';
import {
  countExpiringPlayerContracts,
  parseContractDate,
  resolvePlayerContractMonthsLeft,
} from './contractExpiryHelper';
import { buildMobileClubHomeSummary } from './mobileClubHomeSummary';
import { buildSquadTransferAudit, classifySquadTier } from './transferAudit';
import { buildContractExpiryCentre } from './contractExpiryCentre';
import { evaluateInGameShortlist } from './shortlistAdviceEngine';
import { resolveSaveCompatibility } from './fm27SaveCompatibility';
import { buildTargetVsStarterComparison } from './recruitmentHelpers';
import { ContractHorizonView } from '../components/recruitment/ContractHorizonView';
import { QuickCompareSheet } from '../components/mobile/QuickCompareSheet';

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'p1',
    number: 11,
    name: 'Quinten Boudry',
    position: 'AML, WBL',
    apps: '9',
    minutes: 760,
    rating: 7.12,
    goals: 2,
    xG: 1.8,
    xGPer90: 0.21,
    assists: 3,
    xA: 2.0,
    xAPer90: 0.24,
    drbPer90: 2.1,
    prPassesPer90: 3.0,
    hdrPct: 40,
    intPer90: 1.2,
    tckPct: 68,
    personality: 'Determined',
    age: 27,
    ability: 3.5,
    potential: 3.5,
    expires: '30/06/2028',
    nation: 'BEL',
    wagePw: 410,
    status: 'Starter',
    teamSlot: 0,
    ipRole: 'Winger',
    oopRole: 'Tracking Winger',
    notes: '',
    attributes: {
      pace: 13,
      acceleration: 13,
      stamina: 10,
      jumpingReach: 9,
      determination: 16,
      passing: 12,
      finishing: 10,
      tackling: 10,
      firstTouch: 12,
      decisions: 12,
      workRate: 13,
      offTheBall: 13,
      crossing: 12,
      dribbling: 11,
      technique: 12,
      anticipation: 12,
      composure: 11,
      concentration: 11,
      positioning: 10,
      vision: 11,
      agility: 12,
      balance: 11,
      strength: 9,
    },
    ...overrides,
  };
}

function makeShortlistTarget(overrides: Partial<RecruitmentTarget> = {}): RecruitmentTarget {
  return {
    uid: 9001,
    name: 'Adem Imeri',
    age: 21,
    nationality: 'KOS',
    currentClub: 'KSK Heist',
    primaryPosition: 'AML',
    secondaryPositions: [],
    contractExpiryMonths: 18,
    isFreeAgent: false,
    isLoanCandidate: true,
    demandedWageEur: 0,
    currentWagePw: 0,
    transferValue: 25_000,
    personality: 'Balanced',
    preferredFoot: 'Right',
    heightCm: 178,
    attributes: {
      pace: 11,
      acceleration: 12,
      stamina: 15,
      jumpingReach: 7,
      determination: 8,
      passing: 10,
      finishing: 9,
      tackling: 6,
      firstTouch: 11,
      decisions: 10,
      workRate: 10,
      offTheBall: 10,
      crossing: 10,
      dribbling: 13,
      technique: 11,
      anticipation: 10,
      composure: 9,
      concentration: 9,
      positioning: 7,
      vision: 10,
      agility: 12,
      balance: 10,
      strength: 7,
    },
    ...overrides,
  };
}

test('R126: Home, Transfer Audit, and Contract Expiry Centre agree on exact 12-month expiring player counts', () => {
  const saveDate = '03/10/2027';
  const players: PlayerRecord[] = [
    // 3 senior players expiring within 12m (30/06/2028 = 8m from 03/10/2027)
    makePlayer({
      id: 's1',
      name: 'Visar Shala',
      expires: '30/06/2028',
      contractExpiryMonths: 8,
      teamSlot: 0,
    }),
    makePlayer({
      id: 's2',
      name: 'Stephane Chirishungu',
      expires: '30/06/2028',
      contractExpiryMonths: 8,
      teamSlot: 0,
    }),
    makePlayer({
      id: 's3',
      name: 'Brend Leeflang',
      expires: '30/06/2028',
      contractExpiryMonths: 8,
      teamSlot: 0,
    }),
    // 3 U21 / Reserve players also expiring within 12m
    makePlayer({
      id: 'y1',
      name: 'U21 Mid',
      expires: '30/06/2028',
      contractExpiryMonths: 8,
      teamSlot: 1,
      status: 'Youth',
      age: 18,
    }),
    makePlayer({
      id: 'y2',
      name: 'U21 Def',
      expires: '30/06/2028',
      contractExpiryMonths: 8,
      teamSlot: 1,
      status: 'Youth',
      age: 19,
    }),
    makePlayer({
      id: 'y3',
      name: 'U21 Fwd',
      expires: '30/06/2028',
      contractExpiryMonths: 8,
      teamSlot: 2,
      status: 'Youth',
      age: 17,
    }),
    // Trialist with stale contractExpiryMonths MUST be excluded everywhere
    makePlayer({
      id: 't1',
      name: 'Trialist Player',
      onTrial: true,
      expires: '--',
      contractExpiryMonths: 6,
      teamSlot: 0,
    }),
    // Missing contract date MUST NOT be guessed even if contractExpiryMonths was set
    makePlayer({
      id: 'm1',
      name: 'Missing Expiry',
      expires: '--',
      contractExpiryMonths: 6,
      teamSlot: 0,
    }),
    // Long-term contract (> 12m)
    makePlayer({
      id: 'l1',
      name: 'Long Term Starter',
      expires: '30/06/2029',
      contractExpiryMonths: 20,
      teamSlot: 0,
    }),
    // Fallback when expires is completely empty (e.g. legacy fixture without date string)
    makePlayer({
      id: 'f1',
      name: 'Omitted Expiry',
      expires: '',
      contractExpiryMonths: 9,
      teamSlot: 0,
    }),
  ];

  // parseContractDate sanity
  assert.equal(parseContractDate('--'), null);
  assert.equal(parseContractDate('N/A'), null);
  assert.ok(parseContractDate('30/06/2028') instanceof Date);
  assert.equal(resolvePlayerContractMonthsLeft(players[6], saveDate), null); // trialist
  assert.equal(resolvePlayerContractMonthsLeft(players[7], saveDate), null); // explicit '--'
  assert.equal(resolvePlayerContractMonthsLeft(players[9], saveDate), 9); // empty fallback

  const counts = countExpiringPlayerContracts(players, saveDate, 12);
  assert.equal(counts.allClubCount, 7);
  assert.equal(counts.seniorCount, 4);
  assert.equal(counts.youthCount, 3);
  assert.equal(counts.onLoanCount, 0);

  const audit = buildSquadTransferAudit(players, saveDate);
  const home = buildMobileClubHomeSummary({
    hydrated: null,
    players,
    matches: [],
    staff: [] as StaffRecord[],
    saveDate,
  });
  const centre = buildContractExpiryCentre({
    players: audit.playerAdvice,
    staff: [],
    saveDate,
  });

  // All 3 surfaces agree on the exact same player count (7)
  assert.equal(audit.expiringWithin12mCount, 7);
  assert.equal(centre.playerCount, 7);
  const contractsAlert = home.alerts.find((a) => a.id === 'contracts');
  assert.ok(contractsAlert, 'Home should show Expiring Contracts alert');
  assert.equal(contractsAlert.detail, '7 players ≤ 12m (4 first-team, 3 U21/res)');
});

test('R126: ContractHorizonView renders only longer-term (12m+) contracts inside a collapsed drawer and never duplicates <=12m players', () => {
  const saveDate = '03/10/2027';
  const players: PlayerRecord[] = [
    makePlayer({ id: 'exp1', name: 'Visar Shala', expires: '30/06/2028' }),
    makePlayer({ id: 'w1', name: 'Watch Player', expires: '31/12/2028' }),
    makePlayer({ id: 'sec1', name: 'Secure Player', expires: '30/06/2030' }),
  ];
  const audit = buildSquadTransferAudit(players, saveDate);
  const critical6m = audit.playerAdvice.filter((i) => i.monthsLeft !== null && i.monthsLeft <= 6);
  const warning12m = audit.playerAdvice.filter(
    (i) => i.monthsLeft !== null && i.monthsLeft > 6 && i.monthsLeft <= 12,
  );
  const watch18m = audit.playerAdvice.filter(
    (i) => i.monthsLeft !== null && i.monthsLeft > 12 && i.monthsLeft <= 18,
  );
  const secure18mPlus = audit.playerAdvice.filter(
    (i) => i.monthsLeft === null || i.monthsLeft > 18,
  );

  const html = renderToStaticMarkup(
    React.createElement(ContractHorizonView, {
      contractHorizonSummary: {
        critical6m,
        warning12m,
        watch18m,
        secure18mPlus,
        wageAtRisk12m: 410,
        keyAssetsAtRisk: [],
        projectedWageFreed: 0,
        activeList: [...watch18m, ...secure18mPlus],
      },
      contractHorizonTier: 'ALL',
      setContractHorizonTier: () => undefined,
      onSelectPlayer: () => undefined,
    }),
  );

  assert.match(html, /^<details /);
  assert.ok(html.includes('Longer-term contracts (12m+)'));
  assert.ok(html.includes('Watch Player'));
  assert.ok(html.includes('Secure Player'));
  assert.ok(
    !html.includes('Visar Shala'),
    '<=12m expiring player must never be duplicated in ContractHorizonView',
  );
});

test('R126: Shortlist engine never outputs +-negative upgrade copy or fake savings from unknown wages', () => {
  const saveDate = '03/10/2027';
  // Strong expiring AML starter (Quinten Boudry) + weaker AMR starter so W bucket has 2 starters
  const boudry = makePlayer({
    id: 'boudry',
    name: 'Quinten Boudry',
    position: 'AML, WBL',
    expires: '30/06/2028',
    wagePw: 410,
    ability: 3.5,
    status: 'Starter',
  });
  const weakWinger = makePlayer({
    id: 'weak-rw',
    name: 'Weak Winger',
    position: 'AMR',
    expires: '30/06/2029',
    wagePw: 320,
    ability: 2.5,
    personality: 'Unambitious',
    status: 'Starter',
    attributes: {
      pace: 9,
      acceleration: 9,
      stamina: 8,
      jumpingReach: 7,
      determination: 6,
      passing: 8,
      finishing: 7,
      tackling: 6,
      firstTouch: 8,
      decisions: 8,
      workRate: 7,
      offTheBall: 8,
      crossing: 8,
      dribbling: 8,
      technique: 8,
    },
  });
  const squad = [boudry, weakWinger];
  const audit = buildSquadTransferAudit(squad, saveDate, {
    balanceNum: -500_000,
    wagePayrollWeekly: 730,
    wageBudgetWeekly: 800,
  });

  // Target with unknown wage (0) who loses to Boudry on Role Fit and DNA
  const imeri = makeShortlistTarget({
    uid: 9001,
    name: 'Adem Imeri',
    currentWagePw: 0,
    demandedWageEur: 0,
  });
  const shortlistResult = evaluateInGameShortlist({
    shortlistTargets: [imeri],
    squadPlayers: squad,
    audit,
  });

  const item = shortlistResult.items[0];
  assert.ok(item);
  assert.doesNotMatch(item.whyUpgradeOrHold, /\+-/, 'Must never render "+-" double sign');
  if (item.tier === 'direct_xi_upgrade') {
    assert.ok(
      (item.footballDelta ?? 0) > 0,
      `direct_xi_upgrade must only trigger with positive footballDelta, got ${item.footballDelta}`,
    );
    assert.notEqual(
      item.targetIncumbent?.name,
      'Quinten Boudry',
      'Must never claim Direct XI Upgrade over an incumbent who beats the target',
    );
  }

  // Shortlist QuickCompareSheet must never show "£-410/wk" when target wage is unknown
  const cmpUnknown = buildTargetVsStarterComparison(imeri, boudry);
  const modalUnknownHtml = renderToStaticMarkup(
    React.createElement(QuickCompareSheet, {
      mode: 'shortlist',
      isOpen: true,
      onClose: () => undefined,
      activeComparison: { target: imeri, starter: boudry, comparison: cmpUnknown },
      shortlistAdvice: item,
      trackedTargets: [],
      onOpenTargetCard: () => undefined,
      onToggleTrack: () => undefined,
      onAskAnalyst: () => undefined,
    }),
  );
  assert.ok(!modalUnknownHtml.includes('£-410'), 'Must never render £-410/wk');
  assert.ok(modalUnknownHtml.includes('Wage gap unknown'));

  // When both wages are known and target is cheaper, format as -£110/wk (not £-110/wk)
  const paidTarget = makeShortlistTarget({
    uid: 9002,
    name: 'Known Wage Winger',
    currentWagePw: 300,
    demandedWageEur: 300,
  });
  const cmpKnown = buildTargetVsStarterComparison(paidTarget, boudry);
  const modalKnownHtml = renderToStaticMarkup(
    React.createElement(QuickCompareSheet, {
      mode: 'shortlist',
      isOpen: true,
      onClose: () => undefined,
      activeComparison: { target: paidTarget, starter: boudry, comparison: cmpKnown },
      shortlistAdvice: null,
      trackedTargets: [],
      onOpenTargetCard: () => undefined,
      onToggleTrack: () => undefined,
      onAskAnalyst: () => undefined,
    }),
  );
  assert.ok(modalKnownHtml.includes('-£110/wk'));
  assert.ok(!modalKnownHtml.includes('£-110/wk'));
});

test('R126: fm_layout_patcher classifies 27.1.1+2511875 as verified/known and preserves unique MatchRecordLayout without UnsupportedGameError', () => {
  const pyScript = `
import dataclasses, importlib.util, json, sys, types

# Build a realistic stub of fmsave 0.17.0 including fm27_27_1_1 with its own MATCH_RECORDS
@dataclasses.dataclass(frozen=True)
class LayoutEntry:
    region: str
    schema: int
    build: str
    layout: object

@dataclasses.dataclass(frozen=True)
class TacticsLayout:
    taker_markers: tuple

@dataclasses.dataclass(frozen=True)
class MatchRecordLayout:
    position_bits: tuple

@dataclasses.dataclass(frozen=True)
class LayoutMatch:
    layout: object
    exact: bool
    source_build: str
    source_schema: int | None

@dataclasses.dataclass(frozen=True)
class ClubTableLayout:
    tail_bytes: int

@dataclasses.dataclass(frozen=True)
class ClubLayouts:
    table: ClubTableLayout
    fallback: LayoutMatch | None = None

@dataclasses.dataclass(frozen=True)
class LegacyClubLayouts:
    table: ClubTableLayout
    fallback_table: object = None

fm27_27_0_0 = types.ModuleType("fmsave._layouts.fm27_27_0_0")
fm27_27_0_0.BUILD = "27.0.0+2490000"
fm27_27_0_0.KNOWN_BUILDS = ("27.0.0+2490000",)
fm27_27_0_0.TACTICS = TacticsLayout(taker_markers=(b"\\x01\\x05\\x02",))
fm27_27_0_0.MATCH_RECORDS = MatchRecordLayout(position_bits=((0, "GK"),))
fm27_27_0_0.CLUB_TABLE = ClubTableLayout(tail_bytes=0)
fm27_27_0_0.LAYOUTS = (
    LayoutEntry("tactics_man", 10, fm27_27_0_0.BUILD, fm27_27_0_0.TACTICS),
    LayoutEntry("game_db", 4000, fm27_27_0_0.BUILD, fm27_27_0_0.MATCH_RECORDS),
    LayoutEntry("game_db", 4000, fm27_27_0_0.BUILD, fm27_27_0_0.CLUB_TABLE),
)

fm27_27_1_0 = types.ModuleType("fmsave._layouts.fm27_27_1_0")
fm27_27_1_0.BUILD = "27.1.0+2505117"
fm27_27_1_0.KNOWN_BUILDS = ()
fm27_27_1_0.CLUB_TABLE = ClubTableLayout(tail_bytes=5)
fm27_27_1_0.LAYOUTS = (
    LayoutEntry("game_db", 4000, fm27_27_1_0.BUILD, fm27_27_1_0.CLUB_TABLE),
)

fm27_27_1_1 = types.ModuleType("fmsave._layouts.fm27_27_1_1")
fm27_27_1_1.BUILD = "27.1.1+2511875"
fm27_27_1_1.KNOWN_BUILDS = ()
fm27_27_1_1.MATCH_RECORDS = MatchRecordLayout(position_bits=((0, "GK"), (5, "WBR"), (6, "WBL")))
fm27_27_1_1.LAYOUTS = (
    LayoutEntry("game_db", 4000, fm27_27_1_1.BUILD, fm27_27_1_0.CLUB_TABLE),
    LayoutEntry("game_db", 4000, fm27_27_1_1.BUILD, fm27_27_1_1.MATCH_RECORDS),
)

fm27_27_2_0 = types.ModuleType("fmsave._layouts.fm27_27_2_0")
fm27_27_2_0.BUILD = "27.2.0+2531741"
fm27_27_2_0.KNOWN_BUILDS = ()
fm27_27_2_0.LAYOUTS = (
    LayoutEntry("game_db", 4000, fm27_27_2_0.BUILD, fm27_27_1_0.CLUB_TABLE),
)

fm27_27_2_1 = types.ModuleType("fmsave._layouts.fm27_27_2_1")
fm27_27_2_1.BUILD = "27.2.1+2540000"
fm27_27_2_1.KNOWN_BUILDS = ()
fm27_27_2_1.LAYOUTS = (
    LayoutEntry("game_db", 4000, fm27_27_2_1.BUILD, fm27_27_1_0.CLUB_TABLE),
)

layouts_mod = types.ModuleType("fmsave._layouts")
layouts_mod.LayoutEntry = LayoutEntry
layouts_mod.LayoutMatch = LayoutMatch
layouts_mod.fm27_27_0_0 = fm27_27_0_0
layouts_mod.fm27_27_1_0 = fm27_27_1_0
layouts_mod.fm27_27_1_1 = fm27_27_1_1
layouts_mod.fm27_27_2_0 = fm27_27_2_0
layouts_mod.fm27_27_2_1 = fm27_27_2_1
layouts_mod._build_modules = lambda: (fm27_27_0_0, fm27_27_1_0, fm27_27_1_1, fm27_27_2_0, fm27_27_2_1)
layouts_mod.known_builds = lambda: tuple(b for m in layouts_mod._build_modules() for b in m.KNOWN_BUILDS)
layouts_mod.registered_layouts = lambda: tuple(e for m in layouts_mod._build_modules() for e in m.LAYOUTS)

fmsave_pkg = types.ModuleType("fmsave")
context_mod = types.ModuleType("fmsave._context")
scan_mod = types.ModuleType("fmsave._scan")
scan_mod.decode_date = lambda *_a, **_kw: None
readers_pkg = types.ModuleType("fmsave.readers")
clubs_mod = types.ModuleType("fmsave.readers.clubs")
clubs_mod.find_club_layouts = lambda s, _b: LegacyClubLayouts(table=fm27_27_1_0.CLUB_TABLE) if s == 3999 else ClubLayouts(table=fm27_27_1_0.CLUB_TABLE)
tactics_mod = types.ModuleType("fmsave.readers.tactics")
tactics_mod._read_selection_part = lambda *_a, **_kw: None
planner_mod = types.ModuleType("fmsave.readers.squad_planner")
planner_mod._planner_start = lambda *_a, **_kw: None
planner_mod.read_planner_selectors = lambda *_a, **_kw: []
managed_mod = types.ModuleType("fmsave.readers.managed")
managed_mod._summary_links = lambda *_a, **_kw: []
managed_mod.scouting_budget = lambda *_a, **_kw: None

for name, mod in [
    ("fmsave", fmsave_pkg),
    ("fmsave._layouts", layouts_mod),
    ("fmsave._layouts.fm27_27_0_0", fm27_27_0_0),
    ("fmsave._layouts.fm27_27_1_0", fm27_27_1_0),
    ("fmsave._layouts.fm27_27_1_1", fm27_27_1_1),
    ("fmsave._layouts.fm27_27_2_0", fm27_27_2_0),
    ("fmsave._layouts.fm27_27_2_1", fm27_27_2_1),
    ("fmsave._context", context_mod),
    ("fmsave._scan", scan_mod),
    ("fmsave.readers", readers_pkg),
    ("fmsave.readers.clubs", clubs_mod),
    ("fmsave.readers.tactics", tactics_mod),
    ("fmsave.readers.squad_planner", planner_mod),
    ("fmsave.readers.managed", managed_mod),
]:
    sys.modules[name] = mod

spec = importlib.util.spec_from_file_location("fm_layout_patcher_r126", "public/fm_layout_patcher.py")
patcher = importlib.util.module_from_spec(spec)
spec.loader.exec_module(patcher)

assert patcher.apply_fmsave_runtime_patches() is True
assert patcher.register_dynamic_fm27_build("27.1.1+2511875") is True
assert patcher.register_dynamic_fm27_build("27.2.2+9999999") is True

# Verify patched find_club_layouts supports fmsave 0.19.0+/0.20.0 ClubLayouts.fallback (LayoutMatch)
club_layouts_2711 = clubs_mod.find_club_layouts(None, "27.1.1+2511875")
assert isinstance(club_layouts_2711.fallback, LayoutMatch)
assert club_layouts_2711.fallback.layout is fm27_27_0_0.CLUB_TABLE
assert club_layouts_2711.fallback.exact is False
assert club_layouts_2711.fallback.source_build == fm27_27_0_0.BUILD
assert club_layouts_2711.fallback.source_schema == 4000

# Verify legacy fmsave 0.18.7 ClubLayouts.fallback_table schema remains supported
legacy_club_layouts = clubs_mod.find_club_layouts(3999, "27.1.1+2511875")
assert legacy_club_layouts.fallback_table is fm27_27_0_0.CLUB_TABLE

# Verify _find_fm27_layout invariant: unique MatchRecordLayout for 27.1.1+2511875 schema 4000
match_entries_2711 = [
    e for e in layouts_mod.registered_layouts()
    if e.region == "game_db" and isinstance(e.layout, MatchRecordLayout) and e.build == "27.1.1+2511875" and e.schema == 4000
]
unique_layouts_2711 = {e.layout for e in match_entries_2711}
assert len(unique_layouts_2711) == 1, f"Expected 1 unique MatchRecordLayout, got {unique_layouts_2711}"
only_layout = next(iter(unique_layouts_2711))
assert only_layout == fm27_27_1_1.MATCH_RECORDS, "Must preserve fm27_27_1_1.MATCH_RECORDS"

# Future unseen 27.2.2 should inherit 27.1.1's updated MatchRecordLayout cleanly when 27.2 modules are absent
match_entries_2722 = [
    e for e in layouts_mod.registered_layouts()
    if e.region == "game_db" and isinstance(e.layout, MatchRecordLayout) and e.build == "27.2.2+9999999"
]
assert len({e.layout for e in match_entries_2722}) == 1
assert match_entries_2722[0].layout == fm27_27_1_1.MATCH_RECORDS

summary_2711 = patcher.build_patch_compatibility_summary("27.1.1+2511875", {"players": True})
summary_2722 = patcher.build_patch_compatibility_summary("27.2.2+9999999", {"players": True})
print(json.dumps({"s2711": summary_2711, "s2722": summary_2722}))
`;
  const raw = execFileSync('python3', ['-c', pyScript], {
    cwd: process.cwd(),
    encoding: 'utf8',
    timeout: 15_000,
  });
  const parsed = JSON.parse(raw.trim()) as {
    s2711: PatchCompatibilitySummary;
    s2722: PatchCompatibilitySummary;
  };

  assert.equal(parsed.s2711.layoutStatus, 'known');
  assert.equal(parsed.s2711.isUntestedBuild, false);
  assert.equal(parsed.s2711.advisory, null);

  assert.equal(parsed.s2722.layoutStatus, 'dynamic');
  assert.equal(parsed.s2722.isUntestedBuild, true);

  const resolved2711 = resolveSaveCompatibility({
    build: '27.1.1+2511875',
    game: 'FM27',
    knownBuild: true,
    fmsaveVersion: '0.17.0',
    patchCompatibility: parsed.s2711,
  });
  assert.equal(resolved2711.level, 'verified');
  assert.equal(resolved2711.needsAttention, false);

  const resolved2722 = resolveSaveCompatibility({
    build: '27.2.2+9999999',
    game: 'FM27',
    knownBuild: true,
    fmsaveVersion: '0.17.0',
    patchCompatibility: parsed.s2722,
  });
  assert.equal(resolved2722.level, 'untested');
  assert.equal(resolved2722.needsAttention, true);
});

test('countExpiringPlayerContracts matches classifySquadTier for zero/negative/NaN ages with youth playing-time promise', () => {
  const saveDate = '03/10/2027';
  const youthPromise = { promisedPlayingTime: 'Youth' } as PlayerRecord['contractDetails'];

  const zeroAgePlayer = makePlayer({
    id: 'age-0',
    name: 'Undecoded Age Player',
    age: 0,
    expires: '30/06/2028',
    teamSlot: 0,
    status: 'Rotation',
    contractDetails: youthPromise,
  });
  const negAgePlayer = makePlayer({
    id: 'age-neg',
    name: 'Negative Age Player',
    age: -2,
    expires: '30/06/2028',
    teamSlot: 0,
    status: 'Rotation',
    contractDetails: youthPromise,
  });
  const validYouthPlayer = makePlayer({
    id: 'age-19',
    name: 'True Youth Prospect',
    age: 19,
    expires: '30/06/2028',
    teamSlot: 0,
    status: 'Rotation',
    contractDetails: youthPromise,
  });

  assert.equal(classifySquadTier(zeroAgePlayer), 'senior');
  assert.equal(classifySquadTier(negAgePlayer), 'senior');
  assert.equal(classifySquadTier(validYouthPlayer), 'youth_reserve');

  const counts = countExpiringPlayerContracts(
    [zeroAgePlayer, negAgePlayer, validYouthPlayer],
    saveDate,
    12,
  );
  assert.equal(counts.allClubCount, 3);
  assert.equal(counts.seniorCount, 2);
  assert.equal(counts.youthCount, 1);
  assert.equal(counts.onLoanCount, 0);
});
