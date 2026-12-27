export const PLAYER_ATTRIBUTES: readonly string[] =
  'corners crossing dribbling finishing firstTouch freeKicks heading longShots longThrows marking passing penalties tackling technique aggression anticipation bravery composure concentration decisions determination flair leadership offTheBall positioning teamwork vision workRate acceleration agility balance jumpingReach naturalFitness pace stamina strength aerialReach commandOfArea communication eccentricity handling kicking oneOnOnes punching reflexes rushingOut throwing'.split(
    ' ',
  );

export const PLAYER_ATTRIBUTE_ALIASES: readonly string[] =
  'firstTouchGk passingGk throwingDistance freeKickTaking penaltyTaking'.split(' ');

export const STAFF_ATTRIBUTES: readonly string[] =
  'attacking defending fitness goalkeeping mental possession set_pieces tactical technical working_with_youngsters adaptability authority determination judging_player_ability judging_player_potential judging_staff_ability man_management motivating negotiating physiotherapy sports_science tactical_knowledge analysing_data'.split(
    ' ',
  );

function expandPrefix(prefix: string, leaves: readonly string[]): string[] {
  return leaves.map((leaf) => `${prefix}${leaf}`);
}

const RUNTIME_PATH_GROUPS: ReadonlyArray<readonly [string, string | readonly string[]]> = [
  ['meta.', 'game build knownBuild saveName gameDateIso gameDateDmy clubUid'],
  ['', 'clubUid'],
  [
    'meta.',
    'clubName clubCountry clubReputation managerName balance scoutingBudget scoutingBudgetRemaining fmsaveVersion fileName fileSizeMb decodedAtIso importScope mountMode patchCompatibility',
  ],
  [
    'players[].',
    'uid name position primaryPosition secondaryPositions age heightCm nation rawMorale moraleLabel weakerFootTraining individualTrainingIntensity condition sharpness leftFoot rightFoot potentialUncertain positionRatings attributes traits scoutBadges internalReliability hiddenPersonality activeSuspensions suspensionsCount homeGrownClub homeGrownNation wagePw expires contractExpiryMonths contractDetails',
  ],
  [
    'players[].contractDetails.',
    'releaseClauses optionalExtensionYears bonuses otherClauses loanWageContributionPct',
  ],
  ['players[].', 'onLoan loanDetails'],
  ['', 'loansOut[]'],
  [
    'players[].',
    'onTrial teamSlot apps subApps minutes rating goals xG pressuresAttempted pressuresPer90 pressureSuccessPct xGPrevented savesTotal xGPer90 assists xA xAPer90 drbPer90 prPassesPer90 hdrPct intPer90 tckPct distanceKm yellowCards redCards marketValue marketValueState marketValueCapped last5Ratings seasonHistory',
  ],
  ['', 'playerMatchStats playerSeasonHistory'],
  ['players[].attributes.', PLAYER_ATTRIBUTES],
  ['players[].attributes.', PLAYER_ATTRIBUTE_ALIASES],
  [
    'staff[].',
    'uid name role age nation club wagePw expires secondaryJob jobRatings scoutingKnowledge',
  ],
  ['', 'staffMarket'],
  [
    'staff[].jobRatings.',
    'fitness_coach goalkeeping_coach set_piece_coach loan_manager physio sports_scientist',
  ],
  ['staff[].attributes.', STAFF_ATTRIBUTES],
  [
    'playedMatches[].',
    'matchId dateIso dateDmy competitionId competition opponent venue result score xGFor xGAgainst possession passCompletion shotsFor shotsAgainst cccFor cccAgainst distanceKm',
  ],
  [
    'teamMatchStats[].',
    'matchId date opponent isHome goalsFor goalsAgainst xgFor xgAgainst shots shotsOnTarget oppShots oppShotsOnTarget possession passCompletion cccFor cccAgainst distanceKm',
  ],
  ['', 'nextOpponentScout'],
  [
    'leagueStanding.',
    'competitionId competitionName position totalTeams played won drawn lost goalsFor goalsAgainst goalDiff points nextOpponentStanding top5 rows fixtures',
  ],
  ['leagueStanding.fixtures[].', 'homeClubUid awayClubUid homeGoals awayGoals dateIso played'],
  ['upcomingFixtures[].', 'dateIso dateDmy competitionId competition opponent venue'],
  ['finances.', 'month balance wagePayrollWeekly wageBudgetWeekly transferBudgetRemaining'],
  [
    'monthlyFinances[].',
    'month balance wageSpend netCashflow totalIncome totalExpenditure incomeExTransfers expenditureExTransfers netTransfers monthlyWageBill',
  ],
  ['transferWindows.', 'isOpen windows'],
  ['competitionRules.', 'competitionName maxSquadSize matchdaySubsLimit maxForeignPlayers'],
  ['activeInjuries[].', 'playerUid playerName typeName date expectedReturn severity cause kind'],
  ['activeSuspensions[].', 'playerUid playerName matchesRemaining competitionName scope reason'],
  [
    'tactics[].',
    'index name styleName mentality inPossessionFormation outOfPossessionFormation isActive teamInstructions slots',
  ],
  ['tactics[].slots[].', 'playerUid position inPossessionRole outOfPossessionRole'],
  ['', 'training setPieces'],
  ['mentoring[].', 'groupNumber label members'],
  ['squadPlanner[].', 'seasonOffset slot positionCode playerUids playerNames'],
  ['', 'activeTransferOffers'],
  [
    'recruitmentTargets[].',
    'uid name age nationality primaryPosition secondaryPositions positionRatings currentClub shortlistOrigin marketCohort shortlistDate personality preferredFoot heightCm currentWagePw transferValue transferValueState contractDetails isFreeAgent isLoanCandidate parentClubWagePw contractExpiryMonths expires demandedWageEur scoutBadges traits playerReputation clubReputation squadStatus clubCountry birthDate secondNationality seasonStats attributes hasAgreedFutureTransfer agreedTransferClub agreedTransferDate agreedTransferType',
  ],
  ['', 'agreedDeals'],
  [
    'jobVacancies[].',
    'club_name advertised_date league_position team_slot verifiedOpenManager clubReputation reputationDelta isStepUp realismTier balance transferBudget wageBudgetWeekly visibleSquadStrength',
  ],
  [
    'governance.',
    'managerContract boardConfidence supporterConfidence boardObjectives clubPromises boardRequests pendingContractRenewals agentContractDiscussions captaincy binaryProbedFields',
  ],
  ['divisionBenchmarks.', 'competitionName scope clubCount byPositionGroup clubSummaries'],
  ['', 'crossLeagueValueIndex facilities'],
  ['facilities.', 'training youth academyCoaching youthRecruitment corporate'],
  [
    'extractionManifest.',
    'seniorSquad youthReserves totalPlayers shortlistScouted staff playedMatches upcomingFixtures activeInjuries activeSuspensions playerMatchStats playerSeasonHistory teamMatchStats tactics tacticInstructionsCount squadPlannerSlots setPieceRoutines mentoringGroups sponsorships hasFinances hasLeagueStanding hasManagerContract hasBoardConfidence hasSupporterConfidence hasBoardObjectives promisesCount boardRequestsCount pendingContractRenewalsCount agentContractDiscussionsCount hasCaptaincy scoutingKnowledgeStaffCount warningsCount fastSync',
  ],
  ['', 'fastSync warnings extractionWarnings stepTimingsMs formerPlayers'],
];

export const DECODER_RUNTIME_PATHS: readonly string[] = RUNTIME_PATH_GROUPS.flatMap(
  ([prefix, leaves]) =>
    expandPrefix(prefix, typeof leaves === 'string' ? leaves.split(' ') : leaves),
);

export function isEmptyDecoderFieldValue(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === 'string') return value.trim().length === 0;
  if (typeof value === 'number') return !Number.isFinite(value);
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === 'object') return Object.keys(value as Record<string, unknown>).length === 0;
  return false;
}

export function collectDecoderFieldPathCounts(
  value: unknown,
  segments: string[],
  index: number,
  out: { total: number; nullCount: number; emptyCount: number },
): void {
  if (index >= segments.length) {
    out.total += 1;
    if (value === undefined || value === null) out.nullCount += 1;
    else if (isEmptyDecoderFieldValue(value)) out.emptyCount += 1;
    return;
  }

  const segment = segments[index];
  const isArray = segment.endsWith('[]');
  const key = isArray ? segment.slice(0, -2) : segment;
  let next: unknown = value;

  if (key) {
    if (!next || typeof next !== 'object' || !(key in (next as Record<string, unknown>))) {
      out.total += 1;
      out.nullCount += 1;
      return;
    }
    next = (next as Record<string, unknown>)[key];
  }

  if (isArray) {
    if (!Array.isArray(next)) {
      out.total += 1;
      out.nullCount += 1;
      return;
    }
    if (next.length === 0) {
      out.total += 1;
      out.emptyCount += 1;
      return;
    }
    for (const item of next) collectDecoderFieldPathCounts(item, segments, index + 1, out);
    return;
  }

  collectDecoderFieldPathCounts(next, segments, index + 1, out);
}

export function classifyDecoderFieldCounts(
  total: number,
  nullCount: number,
  emptyCount: number,
): 'supplied' | 'partial' | 'missing' | 'empty' {
  const present = total - nullCount - emptyCount;
  if (total > 0 && present === total) return 'supplied';
  if (present > 0) return 'partial';
  if (emptyCount > 0 && nullCount === 0) return 'empty';
  return 'missing';
}

export function auditDecoderRuntimeCoverage(
  payload: unknown,
  paths: readonly string[] = DECODER_RUNTIME_PATHS,
): {
  total: number;
  supplied: number;
  partial: number;
  missing: number;
  empty: number;
  pct: number;
} {
  let supplied = 0;
  let partial = 0;
  let missing = 0;
  let empty = 0;
  for (const fieldPath of paths) {
    const counts = { total: 0, nullCount: 0, emptyCount: 0 };
    collectDecoderFieldPathCounts(payload, fieldPath.split('.'), 0, counts);
    const status = classifyDecoderFieldCounts(counts.total, counts.nullCount, counts.emptyCount);
    if (status === 'supplied') supplied += 1;
    else if (status === 'partial') partial += 1;
    else if (status === 'empty') empty += 1;
    else missing += 1;
  }
  const total = paths.length;
  return {
    total,
    supplied,
    partial,
    missing,
    empty,
    pct: total > 0 ? Math.round((supplied / total) * 100) : 100,
  };
}
