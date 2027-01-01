import { PlayerRecord } from '../types/fm27';
import {
  ClubGovernanceState,
  DivisionBenchmarks,
  LastMatchTacticBlueprint,
  RecruitmentTarget,
} from '../types/fmSave';
import {
  DEFAULT_CURRENCY_SYMBOL,
  formatClubMoney,
  formatCompactWeeklyWage,
  formatDisplayDate,
  formatSignedWeeklyWageDelta,
  type CurrencySymbol,
} from './formatting';
import { evaluatePlayerClubDna } from './clubDnaEngine';
import {
  buildScoutTargetPlayerRecord,
  buildTargetVsStarterComparison,
  computeTargetBestRoleFit,
  evaluatePlaybookArchetype,
  evaluateTargetSquadDepth,
  findTopSeniorStarterForPosition,
  formatTargetContractSummary,
} from './recruitmentHelpers';
import { TransferActionVerdict } from './transferAudit';
import { classifyPositionGroup } from './positionGroup';
import { selectPositionPeerCohort } from './percentileCohort';
import { isAgeAtLeast, isAgeAtMost } from './ageValidity';
import { readPlayerAttribute, readValidAttribute } from './attributeValidity';
import {
  resolvePlayerContractMonthsLeft,
  resolveTargetContractExpiryMonths,
} from './contractExpiryHelper';
import {
  canRenewPlayerContract,
  isActiveClubPlayer,
  isIncomingLoanPlayer,
  resolveClubWeeklyWageShare,
} from './loanSemantics';
import { resolveTargetExpectedWagePw } from './targetWagePrecedence';

export interface PercentilePizzaSlice {
  key: string;
  label: string;
  shortLabel: string;
  value: number | null;
  percentile: number | null; // 0..99 or null when unencoded
  category: 'physical' | 'mental' | 'technical' | 'goalkeeping';
  benchmarkValue?: number;
}

export type PromiseAlignmentStatus =
  'unverified' | 'preseason' | 'breached' | 'at_risk' | 'met' | 'on_track' | 'none';

export type PromiseAlignmentTone = 'critical' | 'warning' | 'positive' | 'info' | 'neutral';

export interface PromiseAlignmentSummary {
  status: PromiseAlignmentStatus;
  label: string;
  tone: PromiseAlignmentTone;
}

export interface CardIntelligenceSummary {
  verdictLabel: string;
  tone: 'emerald' | 'sky' | 'amber' | 'rose' | 'slate';
  inlineRationale: string;
  topStrength: string;
  primaryRisk: string;
  dnaFitPct: number | null;
  valueTag: string;
  promiseTag: string | null;
  promiseAlignment?: PromiseAlignmentSummary;
  tacticalFitNote: string;
  pizzaSlices: PercentilePizzaSlice[];
}

export interface ScoutCardIntelligenceSummary extends CardIntelligenceSummary {
  bestIpRole: string;
  bestOopRole: string;
  bestRoleFitPct: number | null;
  archetypeLabel: string;
  starterName: string | null;
  starterDnaDelta: number | null;
  depthPriority: 'Critical Gap' | 'Upgrade Opportunity' | 'Depth Cover' | 'Well Covered';
  cost3YrLabel: string;
  contractSummary: string;
  syntheticPlayerRecord: PlayerRecord;
  starterRecord: PlayerRecord | null;
}

const PIZZA_SPECS: Record<
  'GK' | 'DEF' | 'MID' | 'FWD',
  Array<{
    key: keyof PlayerRecord['attributes'];
    label: string;
    shortLabel: string;
    category: PercentilePizzaSlice['category'];
  }>
> = {
  GK: [
    { key: 'reflexes', label: 'Reflexes', shortLabel: 'REF', category: 'goalkeeping' },
    { key: 'handling', label: 'Handling', shortLabel: 'HAN', category: 'goalkeeping' },
    { key: 'oneOnOnes', label: 'One on Ones', shortLabel: '1v1', category: 'goalkeeping' },
    { key: 'aerialReach', label: 'Aerial Reach', shortLabel: 'AER', category: 'goalkeeping' },
    { key: 'commandOfArea', label: 'Command', shortLabel: 'CMD', category: 'goalkeeping' },
    { key: 'positioning', label: 'Positioning', shortLabel: 'POS', category: 'mental' },
    { key: 'decisions', label: 'Decisions', shortLabel: 'DEC', category: 'mental' },
    { key: 'agility', label: 'Agility', shortLabel: 'AGI', category: 'physical' },
  ],
  DEF: [
    { key: 'tackling', label: 'Tackling', shortLabel: 'TCK', category: 'technical' },
    { key: 'marking', label: 'Marking', shortLabel: 'MRK', category: 'technical' },
    { key: 'heading', label: 'Heading', shortLabel: 'HEA', category: 'technical' },
    { key: 'passing', label: 'Passing', shortLabel: 'PAS', category: 'technical' },
    { key: 'positioning', label: 'Positioning', shortLabel: 'POS', category: 'mental' },
    { key: 'anticipation', label: 'Anticipation', shortLabel: 'ANT', category: 'mental' },
    { key: 'pace', label: 'Pace', shortLabel: 'PAC', category: 'physical' },
    { key: 'jumpingReach', label: 'Jump Reach', shortLabel: 'JMP', category: 'physical' },
  ],
  MID: [
    { key: 'passing', label: 'Passing', shortLabel: 'PAS', category: 'technical' },
    { key: 'firstTouch', label: 'First Touch', shortLabel: '1ST', category: 'technical' },
    { key: 'tackling', label: 'Tackling', shortLabel: 'TCK', category: 'technical' },
    { key: 'vision', label: 'Vision', shortLabel: 'VIS', category: 'mental' },
    { key: 'decisions', label: 'Decisions', shortLabel: 'DEC', category: 'mental' },
    { key: 'workRate', label: 'Work Rate', shortLabel: 'WRK', category: 'mental' },
    { key: 'stamina', label: 'Stamina', shortLabel: 'STA', category: 'physical' },
    { key: 'pace', label: 'Pace', shortLabel: 'PAC', category: 'physical' },
  ],
  FWD: [
    { key: 'finishing', label: 'Finishing', shortLabel: 'FIN', category: 'technical' },
    { key: 'dribbling', label: 'Dribbling', shortLabel: 'DRI', category: 'technical' },
    { key: 'firstTouch', label: 'First Touch', shortLabel: '1ST', category: 'technical' },
    { key: 'offTheBall', label: 'Off The Ball', shortLabel: 'OTB', category: 'mental' },
    { key: 'composure', label: 'Composure', shortLabel: 'CMP', category: 'mental' },
    { key: 'anticipation', label: 'Anticipation', shortLabel: 'ANT', category: 'mental' },
    { key: 'pace', label: 'Pace', shortLabel: 'PAC', category: 'physical' },
    { key: 'acceleration', label: 'Acceleration', shortLabel: 'ACC', category: 'physical' },
  ],
};

/**
 * Computes position-aware 8-spoke Percentile Pizza slices for any squad player or scout target,
 * benchmarking against squad peers AND division median attributes when available.
 */
export function computePositionPercentilePizza(
  player: PlayerRecord,
  squadPool: PlayerRecord[],
  divisionBenchmarks?: DivisionBenchmarks | null,
): PercentilePizzaSlice[] {
  const { positionGroup: group, peers } = selectPositionPeerCohort(player, squadPool, {
    minGroupSize: 3,
    wingersAsForward: true,
  });
  const specs = PIZZA_SPECS[group];
  const divMedianAttrs = divisionBenchmarks?.byPositionGroup?.[group]?.medianAttributes;

  return specs.map((spec) => {
    const attrKey = String(spec.key);
    const val = readPlayerAttribute(player, attrKey);
    const divBench =
      divMedianAttrs && typeof divMedianAttrs[spec.key] === 'number'
        ? divMedianAttrs[spec.key]
        : undefined;

    if (val === null) {
      return {
        key: attrKey,
        label: spec.label,
        shortLabel: spec.shortLabel,
        value: null,
        percentile: null,
        category: spec.category,
        benchmarkValue: typeof divBench === 'number' ? Number(divBench.toFixed(1)) : undefined,
      };
    }

    const peerVals = peers
      .map((p) => readPlayerAttribute(p, attrKey))
      .filter((n): n is number => n !== null);

    let squadPct = 50;
    if (peerVals.length > 0) {
      const below = peerVals.filter((v) => v < val).length;
      const equal = peerVals.filter((v) => v === val).length;
      squadPct = Math.round(((below + equal * 0.5) / peerVals.length) * 99);
    }

    let finalPct = squadPct;
    if (typeof divBench === 'number' && divBench > 0) {
      // Blend squad rank with division-relative z-score (~1.8 attr pts per quartile)
      const divPct = Math.max(5, Math.min(99, Math.round(50 + (val - divBench) * 11)));
      finalPct = Math.round(squadPct * 0.45 + divPct * 0.55);
    }

    return {
      key: attrKey,
      label: spec.label,
      shortLabel: spec.shortLabel,
      value: val,
      percentile: Math.max(2, Math.min(99, finalPct)),
      category: spec.category,
      benchmarkValue: typeof divBench === 'number' ? Number(divBench.toFixed(1)) : undefined,
    };
  });
}

/**
 * Computes the median weekly wage of eligible senior squad players (non-trial, first-team slot, wage > 0),
 * falling back to 350 when no eligible senior wages exist.
 */
export function computeMedianSeniorSquadWage(allPlayers: PlayerRecord[]): number {
  const seniorWages = allPlayers
    .filter((p) => isActiveClubPlayer(p) && (p.teamSlot === undefined || p.teamSlot === 0))
    .map((p) => resolveClubWeeklyWageShare(p))
    .filter((w): w is number => w !== null && w > 0);
  return seniorWages.length > 0
    ? seniorWages.sort((a, b) => a - b)[Math.floor(seniorWages.length / 2)]
    : 350;
}

/**
 * Unified inline + modal intelligence for any Squad Player card/row.
 */
export function evaluateSquadPlayerCard(
  player: PlayerRecord,
  allPlayers: PlayerRecord[],
  options?: {
    divisionBenchmarks?: DivisionBenchmarks | null;
    governance?: ClubGovernanceState | null;
    activeTactic?: LastMatchTacticBlueprint | null;
    transferVerdict?: TransferActionVerdict | null;
    clubDnaWeights?: Parameters<typeof evaluatePlayerClubDna>[2];
    includePizza?: boolean;
    medianSquadWage?: number;
    saveDate?: string | null;
    isFastSync?: boolean;
  },
): CardIntelligenceSummary {
  const dna = evaluatePlayerClubDna(
    player.position,
    player.attributes,
    options?.clubDnaWeights,
    options?.divisionBenchmarks ?? null,
  );
  const includePizza = options?.includePizza ?? true;
  const pizzaSlices = includePizza
    ? computePositionPercentilePizza(player, allPlayers, options?.divisionBenchmarks ?? null)
    : [];

  const ratedSlices = includePizza
    ? pizzaSlices.filter(
        (s): s is PercentilePizzaSlice & { value: number; percentile: number } =>
          s.value !== null && s.percentile !== null,
      )
    : [];
  const sortedSlices = [...ratedSlices].sort((a, b) => b.percentile - a.percentile);
  const bestSlice = sortedSlices[0];
  const weakSlice = sortedSlices[sortedSlices.length - 1];

  const topStrength = bestSlice
    ? `${bestSlice.label} ${bestSlice.value}/20 (${bestSlice.percentile}th pct)`
    : dna.overallDnaScore !== null
      ? `Club DNA ${dna.overallDnaScore}%`
      : 'Club DNA Unrated';

  const promiseAudit = options?.governance?.playerPromiseAudits.find(
    (pa) => pa.playerId === player.id || (player.uid && pa.playerUid === player.uid),
  );
  const promiseTag = promiseAudit
    ? promiseAudit.status === 'breached'
      ? `Promise Risk: ${promiseAudit.promisedPlayingTime}`
      : promiseAudit.status === 'at_risk'
        ? `Monitor: ${promiseAudit.promisedPlayingTime}`
        : promiseAudit.status === 'met'
          ? `Promise Met`
          : null
    : null;

  const isFastSyncUnverified =
    promiseAudit?.status === 'unverified' ||
    options?.governance?.seasonStatsAvailable === false ||
    (Boolean(options?.isFastSync) && options?.governance?.seasonStatsAvailable !== true);

  let promiseAlignment: PromiseAlignmentSummary;
  if (isFastSyncUnverified) {
    promiseAlignment = {
      status: 'unverified',
      label:
        promiseAudit?.note ||
        'Season minutes skipped by Fast Sync. Run Full Sync to verify promises',
      tone: 'neutral',
    };
  } else if (promiseAudit?.status === 'preseason') {
    promiseAlignment = {
      status: 'preseason',
      label: promiseAudit.note || 'Pre-season. Tracked promise awaits competitive matches',
      tone: 'info',
    };
  } else if (promiseAudit?.status === 'breached') {
    promiseAlignment = {
      status: 'breached',
      label: promiseTag || promiseAudit.note,
      tone: 'critical',
    };
  } else if (promiseAudit?.status === 'at_risk') {
    promiseAlignment = {
      status: 'at_risk',
      label: promiseTag || promiseAudit.note,
      tone: 'warning',
    };
  } else if (promiseAudit?.status === 'met' || promiseAudit?.status === 'on_track') {
    promiseAlignment = {
      status: promiseAudit.status,
      label: promiseAudit.note || 'Playing-time promise currently aligned with minutes',
      tone: 'positive',
    };
  } else {
    promiseAlignment = {
      status: 'none',
      label: 'No active playing-time promise tracked',
      tone: 'neutral',
    };
  }

  let primaryRisk = weakSlice
    ? `${weakSlice.label} ${weakSlice.value}/20 (${weakSlice.percentile}th pct)`
    : 'Balanced profile';

  const decodedStamina = readPlayerAttribute(player, 'stamina');
  const rawExpiryMonths = player.contractExpiryMonths;
  const resolvedContractMonths = canRenewPlayerContract(player)
    ? resolvePlayerContractMonthsLeft(player, options?.saveDate)
    : null;
  const contractMonthsLeft =
    resolvedContractMonths === null
      ? null
      : !options?.saveDate &&
          typeof rawExpiryMonths === 'number' &&
          Number.isFinite(rawExpiryMonths) &&
          rawExpiryMonths > 0
        ? Math.round(rawExpiryMonths)
        : resolvedContractMonths;

  if (promiseAudit && (promiseAudit.status === 'breached' || promiseAudit.status === 'at_risk')) {
    primaryRisk = promiseAudit.note;
  } else if (player.status === 'Injured') {
    primaryRisk = 'Currently injured — manage reintegration load';
  } else if (
    decodedStamina !== null &&
    decodedStamina <= 10 &&
    !player.position.toUpperCase().includes('GK')
  ) {
    primaryRisk = `Stamina ${decodedStamina}/20 — Window 1 (60–63') sub candidate`;
  } else if (contractMonthsLeft !== null && contractMonthsLeft <= 6) {
    primaryRisk = `Contract expires in ${Math.max(0, contractMonthsLeft)}m (${formatDisplayDate(player.expires)})`;
  }

  // Value efficiency vs division/squad median wage
  const group = classifyPositionGroup(player.position, { wingersAsForward: true });
  const divWage = options?.divisionBenchmarks?.byPositionGroup?.[group]?.medianWeeklyWage ?? 0;
  const refWage =
    divWage > 0
      ? divWage
      : options?.medianSquadWage !== undefined
        ? options.medianSquadWage
        : computeMedianSeniorSquadWage(allPlayers);

  const incomingLoan = isIncomingLoanPlayer(player);
  const clubWage = resolveClubWeeklyWageShare(player);
  const valueTag = player.onTrial
    ? 'On Trial'
    : incomingLoan && clubWage === 0
      ? 'Zero-Cost Loan'
      : clubWage === null
        ? !Number.isFinite(player.wagePw)
          ? 'Wage not decoded'
          : 'Youth / Non-Contract'
        : dna.overallDnaScore !== null && clubWage <= refWage * 0.75 && dna.overallDnaScore >= 58
          ? 'High Wage Value'
          : dna.overallDnaScore !== null && clubWage >= refWage * 1.45 && dna.overallDnaScore < 62
            ? 'Expensive Wage'
            : 'Fair Market Wage';

  // Verdict label & tone aligned cleanly with Transfers & Youth protection
  const isYouth =
    isAgeAtMost(player.age, 21) &&
    (player.potential - player.ability >= 0.75 || player.teamSlot !== 0);
  let verdictLabel = 'Solid Squad Option';
  let tone: CardIntelligenceSummary['tone'] = 'slate';

  if (player.onTrial) {
    verdictLabel = 'On Trial';
    tone = 'sky';
  } else if (options?.transferVerdict === 'Sell / Transfer List' || player.status === 'Surplus') {
    verdictLabel = 'Surplus / Offload';
    tone = 'rose';
  } else if (
    options?.transferVerdict === 'Protect Youth Asset' ||
    (isYouth && player.potential >= 3.5)
  ) {
    verdictLabel = 'Protect U21 Asset';
    tone = 'sky';
  } else if (options?.transferVerdict === 'Renew Now') {
    verdictLabel = 'Priority Renewal';
    tone = 'amber';
  } else if (
    (dna.overallDnaScore !== null && dna.overallDnaScore >= 68) ||
    player.status === 'Starter'
  ) {
    verdictLabel = 'Core Starter';
    tone = 'emerald';
  } else if (dna.overallDnaScore !== null && dna.overallDnaScore >= 56) {
    verdictLabel = 'Rotation / Cover';
    tone = 'sky';
  } else if (isAgeAtLeast(player.age, 29)) {
    verdictLabel = 'Succession Watch';
    tone = 'amber';
  }

  const tacticalSlot = options?.activeTactic?.starters.find(
    (s) =>
      (player.uid && s.playerUid === player.uid) ||
      (s.playerName && s.playerName.toLowerCase() === player.name.toLowerCase()),
  );
  const tacticalFitNote = tacticalSlot
    ? `Last Tactic: ${tacticalSlot.inPossessionRole || player.ipRole} IP / ${tacticalSlot.outOfPossessionRole || player.oopRole} OOP`
    : `Best Fit: ${player.ipRole || 'Standard'} IP / ${player.oopRole || 'Standard'} OOP`;

  const inlineRationale = `DNA ${dna.overallDnaScore !== null ? `${dna.overallDnaScore}%` : '--'} · ${valueTag}${
    promiseTag ? ` · ${promiseTag}` : ''
  }`;

  return {
    verdictLabel,
    tone,
    inlineRationale,
    topStrength,
    primaryRisk,
    dnaFitPct: dna.overallDnaScore,
    valueTag,
    promiseTag,
    promiseAlignment,
    tacticalFitNote,
    pizzaSlices,
  };
}

/**
 * Unified inline + modal intelligence for EVERY Scout / Shortlist target card.
 */
export function evaluateScoutTargetCard(
  target: RecruitmentTarget,
  squadPlayers: PlayerRecord[],
  options?: {
    divisionBenchmarks?: DivisionBenchmarks | null;
    activeTactic?: LastMatchTacticBlueprint | null;
    governance?: ClubGovernanceState | null;
    clubDnaWeights?: Parameters<typeof evaluatePlayerClubDna>[2];
    currencySymbol?: CurrencySymbol;
  },
): ScoutCardIntelligenceSummary {
  const currencySymbol = options?.currencySymbol ?? DEFAULT_CURRENCY_SYMBOL;
  const synthetic = buildScoutTargetPlayerRecord(target);
  const dna = evaluatePlayerClubDna(
    synthetic.position,
    synthetic.attributes,
    options?.clubDnaWeights,
    options?.divisionBenchmarks ?? null,
  );
  const roleFit = computeTargetBestRoleFit(target);
  const bestIpRole = roleFit.roleName || synthetic.ipRole || 'Standard';
  const bestOopRole = synthetic.oopRole || bestIpRole;
  const archetype = evaluatePlaybookArchetype(target.primaryPosition, target.attributes);
  const depth = evaluateTargetSquadDepth(target.primaryPosition, squadPlayers);
  const starter = findTopSeniorStarterForPosition(target.primaryPosition, squadPlayers);
  const comparison = starter ? buildTargetVsStarterComparison(target, starter) : null;
  const contractDisplay = formatTargetContractSummary(target, currencySymbol);
  const contractSummary = [
    contractDisplay.primaryLabel,
    contractDisplay.wageLabel ? `Wage ${contractDisplay.wageLabel}` : null,
    contractDisplay.trialBadge,
  ]
    .filter(Boolean)
    .join(' · ');
  const pizzaSlices = computePositionPercentilePizza(
    synthetic,
    squadPlayers,
    options?.divisionBenchmarks ?? null,
  );

  const ratedSlices = pizzaSlices.filter(
    (s): s is PercentilePizzaSlice & { value: number; percentile: number } =>
      s.value !== null && s.percentile !== null,
  );
  const sortedSlices = [...ratedSlices].sort((a, b) => b.percentile - a.percentile);
  const topStrength = sortedSlices[0]
    ? `${sortedSlices[0].label} ${sortedSlices[0].value}/20 (${sortedSlices[0].percentile}th pct)`
    : roleFit.fitPct !== null
      ? `${bestIpRole} (${roleFit.fitPct}%)`
      : `${bestIpRole} (Unrated)`;

  const weakSlice = sortedSlices[sortedSlices.length - 1];
  let primaryRisk = weakSlice
    ? `${weakSlice.label} ${weakSlice.value}/20 (${weakSlice.percentile}th pct)`
    : 'Standard scouting variance';

  const decodedStamina =
    readValidAttribute(target.attributes?.stamina) ??
    readValidAttribute(target.attributes?.keyStamina);
  const targetExpiryMonths = resolveTargetContractExpiryMonths(target);

  if (isAgeAtLeast(target.age, 30)) {
    primaryRisk = `Age ${target.age} — short-term bridge only, zero resale upside`;
  } else if (
    decodedStamina !== null &&
    decodedStamina <= 10 &&
    !target.primaryPosition.toUpperCase().includes('GK')
  ) {
    primaryRisk = `Stamina ${decodedStamina}/20 — struggles in FM27 dual-phase pressing`;
  } else if (!target.isFreeAgent && targetExpiryMonths !== null && targetExpiryMonths > 6) {
    primaryRisk = `Under contract (${targetExpiryMonths}m) — transfer fee required`;
  }

  const starterDna = starter
    ? evaluatePlayerClubDna(
        starter.position,
        starter.attributes,
        options?.clubDnaWeights,
        options?.divisionBenchmarks ?? null,
      ).overallDnaScore
    : null;
  const starterDnaDelta =
    starterDna !== null && dna.overallDnaScore !== null ? dna.overallDnaScore - starterDna : null;

  const isCriticalGap = depth.isGenuineGap;
  const isOverstocked = depth.count >= 4;
  const depthPriority: ScoutCardIntelligenceSummary['depthPriority'] = isCriticalGap
    ? 'Critical Gap'
    : starterDnaDelta !== null && starterDnaDelta >= 4
      ? 'Upgrade Opportunity'
      : !isOverstocked
        ? 'Depth Cover'
        : 'Well Covered';

  const expectedWagePw = resolveTargetExpectedWagePw(target);
  const annual3Yr = expectedWagePw !== null ? expectedWagePw * 52 * 3 : 0;
  const cost3YrLabel =
    expectedWagePw === null ? 'Wage TBD' : `${formatClubMoney(annual3Yr, currencySymbol)} / 3y`;

  const valueTag = target.isFreeAgent
    ? 'Free Agent'
    : targetExpiryMonths === null
      ? 'Contract Unknown'
      : targetExpiryMonths <= 6
        ? 'Pre-Contract Eligible'
        : 'Fee Required';

  let verdictLabel = 'Monitor / Depth';
  let tone: CardIntelligenceSummary['tone'] = 'slate';

  if (
    isCriticalGap &&
    dna.overallDnaScore !== null &&
    (dna.overallDnaScore >= 58 || (starterDnaDelta !== null && starterDnaDelta >= 0))
  ) {
    verdictLabel = 'Priority Signing';
    tone = 'emerald';
  } else if (starterDnaDelta !== null && starterDnaDelta >= 5) {
    verdictLabel = `Upgrade (+${starterDnaDelta} DNA)`;
    tone = 'emerald';
  } else if (
    isAgeAtMost(target.age, 22) &&
    dna.overallDnaScore !== null &&
    dna.overallDnaScore >= 56 &&
    (target.isFreeAgent || (targetExpiryMonths !== null && targetExpiryMonths <= 6))
  ) {
    verdictLabel = 'High-Upside U23';
    tone = 'sky';
  } else if (starterDnaDelta !== null && starterDnaDelta <= -6 && isOverstocked) {
    verdictLabel = 'Pass · Covered';
    tone = 'rose';
  } else if (isOverstocked) {
    verdictLabel = 'Low Need · Stocked';
    tone = 'amber';
  } else if (target.isFreeAgent || (targetExpiryMonths !== null && targetExpiryMonths <= 6)) {
    verdictLabel = 'Value Opportunity';
    tone = 'sky';
  }

  const starterBit =
    starter && starterDnaDelta !== null
      ? `${starterDnaDelta > 0 ? '+' : ''}${starterDnaDelta} DNA vs ${starter.name.split(' ').slice(-1)[0]}`
      : depth.label;

  const roleFitLabel = roleFit.fitPct !== null ? `${roleFit.fitPct}% role fit` : 'Role fit unrated';
  const tacticalFitNote = options?.activeTactic
    ? `Fits ${options.activeTactic.inPossessionFormation} as ${bestIpRole} IP / ${bestOopRole} OOP (${roleFitLabel})`
    : `${bestIpRole} IP / ${bestOopRole} OOP (${roleFitLabel})`;

  const wageDeltaLabel =
    comparison?.wageDelta == null
      ? 'Wage TBD'
      : comparison.wageDelta < 0
        ? `${formatCompactWeeklyWage(Math.abs(comparison.wageDelta), currencySymbol)} cheaper`
        : formatSignedWeeklyWageDelta(comparison.wageDelta, currencySymbol, 'compact');

  const promiseTag =
    options?.governance && options.governance.promisesAtRiskCount > 0 && isOverstocked
      ? 'Watch Squad Promises'
      : comparison
        ? `${comparison.ageDelta === null ? 'Age unknown' : comparison.ageDelta <= 0 ? `${Math.abs(comparison.ageDelta)}y younger` : `${comparison.ageDelta}y older`} · ${wageDeltaLabel}`
        : null;

  const inlineRationale = `${starterBit} · ${valueTag}`;

  return {
    verdictLabel,
    tone,
    inlineRationale,
    topStrength,
    primaryRisk,
    dnaFitPct: dna.overallDnaScore,
    valueTag,
    promiseTag,
    tacticalFitNote,
    pizzaSlices,
    bestIpRole,
    bestOopRole,
    bestRoleFitPct: roleFit.fitPct,
    archetypeLabel: archetype.name,
    starterName: starter?.name ?? null,
    starterDnaDelta,
    depthPriority,
    cost3YrLabel,
    contractSummary,
    syntheticPlayerRecord: synthetic,
    starterRecord: starter,
  };
}
