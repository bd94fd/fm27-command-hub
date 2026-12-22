import {
  ActiveSuspensionRecord,
  ContractDetails,
  FormTrend,
  IndividualTrainingIntensity,
  PlayerLoanDetails,
  PlayerMatchRating,
  ScoutBadge,
  SeasonHistoryEntry,
  StaffScoutingKnowledgeEntry,
} from './fmSave';

export type SquadUnitLabel =
  | 'First Team'
  | 'Reserves'
  | 'B-Team / II'
  | 'U23'
  | 'U21'
  | 'U20'
  | 'U19'
  | 'U18'
  | 'C-Team'
  | 'Amateur';

export interface PlayerRecord {
  id: string;
  uid?: number;
  number: number;
  name: string;
  position: string;
  secondaryPositions?: string[];
  apps: string;
  minutes: number;
  rating: number | null;
  goals: number;
  xG: number;
  xGPer90: number;
  assists: number;
  xA: number;
  xAPer90: number;
  drbPer90: number;
  prPassesPer90: number;
  hdrPct: number;
  intPer90: number;
  tckPct: number;
  personality: string;
  age: number;
  ability: number; // 1.0 - 5.0 stars relative to squad baseline (never raw CA)
  potential: number; // 1.0 - 5.0 stars relative to squad baseline (never raw PA)
  condition?: number | null;
  sharpness?: number | null;
  leftFoot?: number;
  rightFoot?: number;
  preferredFoot?: 'Left' | 'Right' | 'Either';
  heightCm?: number;
  expires: string;
  contractExpiryMonths?: number;
  contractDetails?: ContractDetails;
  activeSuspensions?: ActiveSuspensionRecord[];
  nation: string;
  wagePw: number;
  marketValue?: number | null;
  /** Provenance of `marketValue`: "capped" means the stored 300m ceiling, not a valuation. */
  marketValueState?: 'ok' | 'capped' | 'unset' | 'zero';
  marketValueCapped?: boolean;
  /** True when the save stores a potential range code instead of a fixed PA. */
  potentialUncertain?: boolean;
  morale?: string | null;
  rawMorale?: number | null;
  status: 'Starter' | 'Rotation' | 'Injured' | 'Surplus' | 'Youth';
  teamSlot?: number;
  teamType?: number | null;
  ownerTeamType?: number | null;
  teamName?: string | null;
  teamMaxAge?: number | null;
  squadUnit?: SquadUnitLabel;
  onLoan?: boolean;
  loanDetails?: PlayerLoanDetails | null;
  onTrial?: boolean;
  homeGrownClub?: boolean;
  homeGrownNation?: boolean;
  xGPrevented?: number | null;
  savesTotal?: number | null;
  pressuresAttempted?: number | null;
  pressuresCompleted?: number | null;
  pressuresPer90?: number | null;
  pressureSuccessPct?: number | null;
  subApps?: number;
  positionRatings?: Record<string, number> | null;
  traits?: string[];
  scoutBadges?: ScoutBadge[];
  last5Form?: FormTrend;
  last5Ratings?: PlayerMatchRating[];
  statsSource?: 'Season Stats' | 'From Recent Matches';
  seasonHistory?: SeasonHistoryEntry[];
  attributes: {
    // Core outfield attributes (optional for partial CSV/HTML/RTF imports)
    pace?: number;
    acceleration?: number;
    stamina?: number;
    jumpingReach?: number;
    determination?: number;
    passing?: number;
    finishing?: number;
    tackling?: number;
    firstTouch?: number;
    decisions?: number;
    workRate?: number;
    offTheBall?: number;
    // Technical (remaining of 14)
    heading?: number;
    corners?: number;
    crossing?: number;
    technique?: number;
    dribbling?: number;
    freeKicks?: number;
    longShots?: number;
    longThrows?: number;
    marking?: number;
    penalties?: number;
    // Mental (remaining of 14)
    aggression?: number;
    anticipation?: number;
    bravery?: number;
    composure?: number;
    concentration?: number;
    flair?: number;
    leadership?: number;
    positioning?: number;
    teamwork?: number;
    vision?: number;
    // Physical (remaining of 8)
    agility?: number;
    balance?: number;
    naturalFitness?: number;
    strength?: number;
    // Goalkeeping (11)
    aerialReach?: number;
    commandOfArea?: number;
    communication?: number;
    eccentricity?: number;
    handling?: number;
    kicking?: number;
    oneOnOnes?: number;
    punching?: number;
    reflexes?: number;
    rushingOut?: number;
    throwing?: number;
  };
  ipRole: string;
  oopRole: string;
  /** True when decoded from Save.captaincy() in fmsave 0.18.0+ (club captain). */
  isCaptain?: boolean;
  /** True when decoded from Save.captaincy() in fmsave 0.18.0+ (vice-captain). */
  isViceCaptain?: boolean;
  /** Weaker-foot individual training focus decoded in fmsave 0.18.0+ (FM27). */
  weakerFootTraining?: boolean | null;
  /** Individual training intensity decoded in fmsave 0.18.0+ on verified FM27 27.1.1 and 27.2.0 builds only (disabled on 27.2.1 in fmsave 0.21.0). */
  individualTrainingIntensity?: IndividualTrainingIntensity | null;
  notes: string;
}

export interface StaffAttributes {
  attacking?: number | null;
  defending?: number | null;
  fitness?: number | null;
  goalkeeping?: number | null;
  mental?: number | null;
  possession?: number | null;
  set_pieces?: number | null;
  tactical?: number | null;
  technical?: number | null;
  working_with_youngsters?: number | null;
  adaptability?: number | null;
  authority?: number | null;
  determination?: number | null;
  judging_player_ability?: number | null;
  judging_player_potential?: number | null;
  judging_staff_ability?: number | null;
  man_management?: number | null;
  motivating?: number | null;
  negotiating?: number | null;
  physiotherapy?: number | null;
  sports_science?: number | null;
  tactical_knowledge?: number | null;
  analysing_data?: number | null;
}

export interface StaffJobRatings {
  fitness_coach?: number | null;
  goalkeeping_coach?: number | null;
  set_piece_coach?: number | null;
  loan_manager?: number | null;
  physio?: number | null;
  sports_scientist?: number | null;
  director_of_football?: number | null;
  technical_director?: number | null;
  manager?: number | null;
  assistant_manager?: number | null;
  coach?: number | null;
  head_of_youth_development?: number | null;
  scout?: number | null;
  chief_data_analyst?: number | null;
}

export interface StaffRecord {
  id: string;
  uid?: number;
  name: string;
  role: string;
  age: number;
  nation: string;
  club: string;
  /** Null when no staff contract was decoded; never 0, which reads as a real £0 earner. */
  wagePw: number | null;
  expires: string;
  attributes: StaffAttributes;
  /** FM27 secondary job on the current contract (fmsave 0.14.4+); display-only. */
  secondaryJob?: string | null;
  /** FM27 Preferred Jobs ratings (fmsave 0.14.4+); display-only, never fed into star ratings. */
  jobRatings?: StaffJobRatings | null;
  /** Resolved top-5 nation scouting knowledge decoded in fmsave 0.18.0+. */
  scoutingKnowledge?: StaffScoutingKnowledgeEntry[];
}

export type InterestStatus =
  'Extremely Interested' | 'Very Interested' | 'Interested' | 'Unsure' | 'Dubious' | 'No Interest';

export type DealStage =
  | 'Scouted'
  | 'Shortlisted'
  | 'Agent Enquiry'
  | 'Bid Submitted'
  | 'Contract Talks'
  | 'Agreed'
  | 'Rejected';

export interface RecruitmentCase {
  id: string;
  playerId?: string;
  playerName: string;
  position: string;
  age: number | null;
  currentClub: string;
  targetIpRole: string;
  targetOopRole: string;
  interest: InterestStatus;
  stage: DealStage;
  estimatedFee: string;
  estimatedWagePw: number | null;
  expiresOn: string; // YYYY-MM-DD or DD/MM/YYYY
  notes: string;
  updatedAt: string;
}

export interface ShortlistRecord {
  id: string;
  name: string;
  description: string;
  playerIds: string[];
  createdAt: string;
}

export interface MatchLogEntry {
  id: string;
  eventNumber: number;
  date: string;
  competition: string;
  opponent: string;
  venue: 'H' | 'A';
  result: 'W' | 'D' | 'L';
  score: string;
  formation?: string;
  wentToExtraTime?: boolean;
  xGFor: number | null;
  xGAgainst: number | null;
  possession: number | null;
  shotsFor: string;
  shotsAgainst: string;
  cccFor: number | null;
  cccAgainst: number | null;
  passCompletion: number | null;
  goalTimeline: string;
  potm: string;
  defensiveWatchpoints: string;
  tacticalAudit: string;
  source?: 'FM_SAVE' | 'BASELINE' | 'CHAT';
}

export interface DoubleGwTrackerRow {
  player: string;
  stamina: number;
  sat11SepTienen: number;
  wed15SepKnokke: number;
  sat18SepJongCercle: number;
  rolePlanKnokke: string;
  rolePlanJongCercle: string;
}

export interface TrainingSessionDay {
  week: string;
  date: string;
  fixtureContext: string;
  slot1: string;
  slot2: string;
  slot3: string;
  directive: string;
}

export type SetPieceCategoryKey =
  | 'attacking_corners'
  | 'defending_corners'
  | 'attacking_fk_direct'
  | 'attacking_fk_wide'
  | 'attacking_fk_indirect'
  | 'defending_fk_direct'
  | 'defending_fk_wide'
  | 'defending_fk_indirect'
  | 'attacking_throw_ins'
  | 'defending_throw_ins';

export type SetPieceHubGroup = 'corners' | 'free_kicks' | 'throw_ins' | 'penalties';

export type SetPiecePhase = 'attacking' | 'defending';

export type SetPieceFmfExtension = '.acspr' | '.dcspr' | '.afkspr' | '.dfkspr' | '.tispr';

export type SetPieceFrequencyWeight = 2 | 5 | 8;

export type SetPieceThrowInStyle = 'short' | 'mixed' | 'long';

export interface SetPieceThrowInThirdStyles {
  defensiveThird: SetPieceThrowInStyle;
  middleThird: SetPieceThrowInStyle;
  attackingThird: SetPieceThrowInStyle;
}

export interface SetPieceAssignment {
  code: string;
  role: string;
  player: string;
  instruction: string;
  groupId?: number;
  taskId?: number;
  backupTaskId?: number;
  backupInstruction?: string;
}

export interface SetPieceRoutine {
  id: string;
  name: string;
  delivery: string;
  leftTaker: string;
  rightTaker: string;
  category?: SetPieceCategoryKey;
  hubGroup?: Exclude<SetPieceHubGroup, 'penalties'>;
  phase?: SetPiecePhase;
  subType?: string;
  fmfExtension?: SetPieceFmfExtension;
  frequencyWeight?: SetPieceFrequencyWeight;
  swing?: number;
  strategy?: number;
  roleGroupPriority?: number[];
  throwInStyles?: SetPieceThrowInThirdStyles;
  isCustom?: boolean;
  assignments: SetPieceAssignment[];
  auditNote: string;
}

export type CustomSetPieceRoutinesByCategory = Partial<
  Record<SetPieceCategoryKey, SetPieceRoutine[]>
>;

export interface ChronicleEvent {
  eventNumber: number;
  date: string;
  phase: string;
  category: string;
  title: string;
  headlineMetric: string;
  notes: string;
}

export interface SyncBlockOutput {
  docPrompt: string;
  sheetPrompt: string;
  rawTsvRow1G: string;
  rawTsvRow10: string;
}
