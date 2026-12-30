import { JobRealismTier, JobVacancyEntry } from '../types/fmSave';

/** fmsave StaffJob codes; only codes confirmed by in-game staff screens are named. */
const JOB_ROLE_LABELS: Record<number, string> = {
  2: 'Coach',
  4: 'Chairperson',
  6: 'Director',
  8: 'Managing Director',
  10: 'Director of Football',
  12: 'Physio',
  14: 'Scout',
  16: 'Manager',
  20: 'Assistant Manager',
  22: 'Set-Piece Coach',
  26: 'Fitness Coach',
  34: 'Goalkeeping Coach',
  38: 'Chief Doctor',
  40: 'Head of Sports Science',
  44: 'Chief Scout',
  46: 'Doctor',
  48: 'Sports Scientist',
  50: 'Head Physio',
  58: 'Recruitment Analyst',
  60: 'Performance Analyst',
  62: 'Head Performance Analyst',
  64: 'Head of Youth Development',
  66: 'Owner',
  70: 'President',
  86: 'Loan Manager',
  88: 'Technical Director',
};

const VALID_REALISM_TIERS = new Set<JobRealismTier>([
  'Step-Up',
  'Stretch',
  'Realistic',
  'Rebuilding',
]);

function readFiniteNumber(...values: unknown[]): number | null {
  for (const val of values) {
    if (typeof val === 'number' && Number.isFinite(val)) return val;
  }
  return null;
}

function readPositiveFiniteNumber(...values: unknown[]): number | null {
  for (const val of values) {
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) return val;
  }
  return null;
}

function readPositiveInteger(...values: unknown[]): number | null {
  for (const val of values) {
    if (typeof val === 'number' && Number.isInteger(val) && val >= 1) return val;
  }
  return null;
}

function readNonNegativeFiniteNumber(...values: unknown[]): number | null {
  for (const val of values) {
    if (typeof val === 'number' && Number.isFinite(val) && val >= 0) return val;
  }
  return null;
}

/**
 * Normalizes a club reputation value, returning null for missing, non-finite, or <= 0 sentinels
 * (e.g. unemployed manager or undecoded club reputation).
 */
export function normalizePositiveClubReputation(value: unknown): number | null {
  return readPositiveFiniteNumber(value);
}

function readRoleCode(unknown: unknown, rawRoleCode?: unknown): number | null {
  if (typeof rawRoleCode === 'number' && Number.isFinite(rawRoleCode)) return rawRoleCode;
  if (typeof unknown === 'number' && Number.isFinite(unknown)) return unknown;
  if (unknown && typeof unknown === 'object') {
    const role = (unknown as { role?: unknown }).role;
    return typeof role === 'number' && Number.isFinite(role) ? role : null;
  }
  if (typeof unknown !== 'string') return null;
  const match = unknown.match(/\brole\b['"]?\s*:\s*(-?\d+)/);
  if (!match) return null;
  const code = Number(match[1]);
  return Number.isFinite(code) ? code : null;
}

export function classifyJobRealismTier(reputationDelta: number | null): JobRealismTier | null {
  if (reputationDelta === null || !Number.isFinite(reputationDelta)) return null;
  if (reputationDelta >= 700) return 'Stretch';
  if (reputationDelta > 150) return 'Step-Up';
  if (reputationDelta >= -500) return 'Realistic';
  return 'Rebuilding';
}

export function isVerifiedOpenManagerVacancy(vacancy: JobVacancyEntry): boolean {
  if (vacancy.verifiedOpenManager === true) return true;
  return vacancy.roleCode === 16 && vacancy.teamSlot === 0;
}

/**
 * fmsave job vacancies use `club_name`/`competition_name` and put the job code inside the
 * `unknown` map. Normalize that once so the Staff directory, Job Market, and Analyst share
 * verified manager opening fields without exposing raw CA/PA.
 */
export function normalizeJobVacancy(
  vacancy: JobVacancyEntry,
  index = 0,
  currentClubReputation?: number | null,
): JobVacancyEntry {
  const raw = vacancy as Record<string, unknown>;
  const roleCode = readRoleCode(raw.unknown, raw.roleCode ?? raw.role_code);
  const rawRole =
    typeof vacancy.role === 'string' && vacancy.role.trim()
      ? vacancy.role.trim()
      : typeof vacancy.role === 'number'
        ? (JOB_ROLE_LABELS[vacancy.role] ?? null)
        : null;
  const role = rawRole ?? (roleCode !== null ? JOB_ROLE_LABELS[roleCode] : undefined) ?? 'Staff';
  const club =
    (typeof vacancy.club === 'string' && vacancy.club.trim()) ||
    (typeof raw.club_name === 'string' && raw.club_name.trim()) ||
    'Unknown';
  const league =
    (typeof vacancy.league === 'string' && vacancy.league.trim()) ||
    (typeof raw.competition_name === 'string' && raw.competition_name.trim()) ||
    undefined;

  const clubUid = readFiniteNumber(raw.clubUid, raw.club_uid);
  const advertisedDate =
    typeof raw.advertisedDate === 'string' && raw.advertisedDate.trim()
      ? raw.advertisedDate.trim()
      : typeof raw.advertised_date === 'string' && raw.advertised_date.trim()
        ? raw.advertised_date.trim()
        : null;
  const leaguePosition = readPositiveInteger(raw.leaguePosition, raw.league_position);
  const teamSlot = readFiniteNumber(raw.teamSlot, raw.team_slot);
  const clubReputation = readPositiveFiniteNumber(
    raw.clubReputation,
    raw.club_reputation,
    typeof raw.reputation === 'number' ? raw.reputation : null,
  );
  const normalizedCurrentClubRep = normalizePositiveClubReputation(currentClubReputation);
  const hasExplicitInvalidCurrentRep =
    currentClubReputation !== undefined && normalizedCurrentClubRep === null;
  const rawDelta = readFiniteNumber(raw.reputationDelta, raw.reputation_delta);
  const reputationDelta =
    clubReputation === null || hasExplicitInvalidCurrentRep
      ? null
      : rawDelta !== null
        ? rawDelta
        : normalizedCurrentClubRep !== null
          ? clubReputation - normalizedCurrentClubRep
          : null;
  const rawStepUp = raw.isStepUp ?? raw.is_step_up;
  const isStepUp =
    clubReputation === null || hasExplicitInvalidCurrentRep
      ? null
      : typeof rawStepUp === 'boolean'
        ? rawStepUp
        : reputationDelta !== null
          ? reputationDelta > 0
          : null;
  const rawTier = raw.realismTier ?? raw.realism_tier;
  const realismTier =
    clubReputation === null || hasExplicitInvalidCurrentRep
      ? null
      : typeof rawTier === 'string' && VALID_REALISM_TIERS.has(rawTier as JobRealismTier)
        ? (rawTier as JobRealismTier)
        : classifyJobRealismTier(reputationDelta);

  const balance = readFiniteNumber(raw.balance);
  const transferBudget = readNonNegativeFiniteNumber(
    raw.transferBudget,
    raw.transfer_budget_remaining,
    raw.transfer_budget,
  );
  const wageBudgetWeekly = readNonNegativeFiniteNumber(
    raw.wageBudgetWeekly,
    raw.wage_budget_weekly,
    raw.wage_budget,
  );
  const rawSquadStrength = readPositiveFiniteNumber(
    raw.visibleSquadStrength,
    raw.visible_squad_strength,
  );
  const visibleSquadStrength =
    rawSquadStrength !== null
      ? Math.round(Math.max(1, Math.min(20, rawSquadStrength)) * 10) / 10
      : null;
  const verifiedOpenManager =
    raw.verifiedOpenManager === true || raw.verified_open_manager === true;

  return {
    ...vacancy,
    clubUid,
    role,
    club,
    league,
    advertisedDate,
    leaguePosition,
    teamSlot,
    roleCode,
    vacancyIndex: index,
    clubReputation,
    reputationDelta,
    isStepUp,
    realismTier,
    balance,
    transferBudget,
    wageBudgetWeekly,
    visibleSquadStrength,
    verifiedOpenManager,
  };
}
