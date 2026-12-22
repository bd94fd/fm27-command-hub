/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * R601: Pure FIFA Article 19 minor transfer eligibility & passport filtering engine.
 * Zero heavy dependencies so it can be shared cleanly across Shortlist filter engine,
 * Bid Realism, ShortlistView, ScoutTargetDetailModal, and AI Analyst context.
 */

import type { RecruitmentTarget } from '../types/fmSave';
import { parseFmDate } from './fmDate';

export const ADULT_AGE = 18;
export const EU_MINOR_AGE = 16;

export type ShortlistPassportFilter = 'ALL' | 'DOMESTIC' | 'EU_EEA' | 'NON_EU' | 'NO_WORK_PERMIT';

const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

const NATION_ALIASES: Readonly<Record<string, string>> = {
  eng: 'england',
  sco: 'scotland',
  wal: 'wales',
  nir: 'northern ireland',
  'n. ireland': 'northern ireland',
  irl: 'ireland',
  'republic of ireland': 'ireland',
  'rep. of ireland': 'ireland',
  eire: 'ireland',
  fra: 'france',
  esp: 'spain',
  ger: 'germany',
  deu: 'germany',
  ita: 'italy',
  por: 'portugal',
  ned: 'netherlands',
  nld: 'netherlands',
  holland: 'netherlands',
  bel: 'belgium',
  cro: 'croatia',
  hrv: 'croatia',
  sui: 'switzerland',
  che: 'switzerland',
  aut: 'austria',
  pol: 'poland',
  cze: 'czechia',
  'czech republic': 'czechia',
  svk: 'slovakia',
  svn: 'slovenia',
  hun: 'hungary',
  rou: 'romania',
  bul: 'bulgaria',
  bgr: 'bulgaria',
  gre: 'greece',
  grc: 'greece',
  swe: 'sweden',
  den: 'denmark',
  dnk: 'denmark',
  fin: 'finland',
  nor: 'norway',
  isl: 'iceland',
  lie: 'liechtenstein',
  lux: 'luxembourg',
  mlt: 'malta',
  cyp: 'cyprus',
  est: 'estonia',
  lat: 'latvia',
  lva: 'latvia',
  ltu: 'lithuania',
  bra: 'brazil',
  arg: 'argentina',
  uru: 'uruguay',
  col: 'colombia',
  chi: 'chile',
  ecu: 'ecuador',
  par: 'paraguay',
  per: 'peru',
  ven: 'venezuela',
  mex: 'mexico',
  usa: 'united states',
  'u.s.a.': 'united states',
  can: 'canada',
  jpn: 'japan',
  kor: 'south korea',
  'korea republic': 'south korea',
  aus: 'australia',
  nzl: 'new zealand',
  nga: 'nigeria',
  gha: 'ghana',
  civ: 'ivory coast',
  sen: 'senegal',
  cmr: 'cameroon',
  mar: 'morocco',
  alg: 'algeria',
  egy: 'egypt',
  tur: 'turkey',
  türkiye: 'turkey',
  srb: 'serbia',
  ukr: 'ukraine',
};

/** 27 EU member states + 3 EEA states (Iceland, Liechtenstein, Norway) + Switzerland. */
export const EU_EEA_NATIONS: ReadonlySet<string> = new Set([
  'austria',
  'belgium',
  'bulgaria',
  'croatia',
  'cyprus',
  'czechia',
  'denmark',
  'estonia',
  'finland',
  'france',
  'germany',
  'greece',
  'hungary',
  'iceland',
  'ireland',
  'italy',
  'latvia',
  'liechtenstein',
  'lithuania',
  'luxembourg',
  'malta',
  'netherlands',
  'norway',
  'poland',
  'portugal',
  'romania',
  'slovakia',
  'slovenia',
  'spain',
  'sweden',
  'switzerland',
]);

/** UK Home Nations (post-Brexit: outside EU/EEA, share Common Travel Area with Ireland). */
export const UK_HOME_NATIONS: ReadonlySet<string> = new Set([
  'england',
  'scotland',
  'wales',
  'northern ireland',
]);

/** Common Travel Area nations requiring no UK work permit (GBE-exempt in FM27). */
export const WORK_PERMIT_FREE_NATIONS: ReadonlySet<string> = new Set([
  'england',
  'scotland',
  'wales',
  'northern ireland',
  'ireland',
]);

export interface FifaEligibilityContext {
  managedClubCountry?: string | null;
  gameDateIso?: string | null;
}

export interface TargetEligibilityResult {
  nationalities: string[];
  hasDualNationality: boolean;
  isDomestic: boolean;
  hasEuEeaPassport: boolean;
  isNonEu: boolean;
  needsNoWorkPermit: boolean;
  effectiveAge: number | null;
  isMinor: boolean;
  isForeignMinor: boolean;
  mayMoveAsEuMinor: boolean;
  isBlockedForeignU18: boolean;
  eligibleFromIso: string | null;
  eligibleFromLabel: string | null;
  shortBadgeLabel: string | null;
  fifaMinorWarning: string | null;
  dualPassportNote: string | null;
}

export function normalizeNationName(raw?: string | null): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!cleaned || cleaned === '--' || cleaned === 'n/a' || cleaned === 'unknown') return '';
  return NATION_ALIASES[cleaned] ?? cleaned;
}

export function isSameNation(a?: string | null, b?: string | null): boolean {
  const normA = normalizeNationName(a);
  const normB = normalizeNationName(b);
  return normA.length > 0 && normA === normB;
}

export function isEuEeaNation(nation?: string | null): boolean {
  const norm = normalizeNationName(nation);
  return norm.length > 0 && EU_EEA_NATIONS.has(norm);
}

export function isWorkPermitFreeForClub(
  nation?: string | null,
  managedClubCountry?: string | null,
): boolean {
  const normNation = normalizeNationName(nation);
  if (!normNation) return false;

  const normClub = normalizeNationName(managedClubCountry);
  if (!normClub) {
    return WORK_PERMIT_FREE_NATIONS.has(normNation);
  }
  if (normNation === normClub) return true;
  if (UK_HOME_NATIONS.has(normClub)) {
    return WORK_PERMIT_FREE_NATIONS.has(normNation);
  }
  if (EU_EEA_NATIONS.has(normClub)) {
    return EU_EEA_NATIONS.has(normNation);
  }
  return false;
}

export function getTargetNationalities(
  target: Pick<RecruitmentTarget, 'nationality' | 'secondNationality'>,
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of [target.nationality, target.secondNationality]) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    const norm = normalizeNationName(trimmed);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    out.push(trimmed);
  }
  return out;
}

export function isDomesticTarget(
  target: Pick<RecruitmentTarget, 'nationality' | 'secondNationality'>,
  managedClubCountry?: string | null,
): boolean {
  const normClub = normalizeNationName(managedClubCountry);
  if (!normClub) return false;
  return getTargetNationalities(target).some((nat) => normalizeNationName(nat) === normClub);
}

export function hasEuEeaPassport(
  target: Pick<RecruitmentTarget, 'nationality' | 'secondNationality'>,
): boolean {
  return getTargetNationalities(target).some((nat) => isEuEeaNation(nat));
}

export function needsNoWorkPermit(
  target: Pick<RecruitmentTarget, 'nationality' | 'secondNationality'>,
  managedClubCountry?: string | null,
): boolean {
  return getTargetNationalities(target).some((nat) =>
    isWorkPermitFreeForClub(nat, managedClubCountry),
  );
}

export function computeExactAgeOnDate(
  birthDateIso?: string | null,
  referenceDateIso?: string | null,
): number | null {
  const dob = parseFmDate(birthDateIso, { allowBareYear: false });
  const ref = parseFmDate(referenceDateIso, { allowBareYear: false });
  if (!dob || !ref) return null;

  let years = ref.getUTCFullYear() - dob.getUTCFullYear();
  const monthDelta = ref.getUTCMonth() - dob.getUTCMonth();
  if (monthDelta < 0 || (monthDelta === 0 && ref.getUTCDate() < dob.getUTCDate())) {
    years -= 1;
  }
  return years >= 0 ? years : null;
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function computeEighteenthBirthdayIso(birthDateIso?: string | null): string | null {
  const dob = parseFmDate(birthDateIso, { allowBareYear: false });
  if (!dob) return null;
  const targetYear = dob.getUTCFullYear() + ADULT_AGE;
  let month = dob.getUTCMonth() + 1;
  let day = dob.getUTCDate();
  if (month === 2 && day === 29 && !isLeapYear(targetYear)) {
    month = 3;
    day = 1;
  }
  return `${String(targetYear).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function formatJoinDateLabel(isoDate?: string | null): string | null {
  const parsed = parseFmDate(isoDate, { allowBareYear: false });
  if (!parsed) return null;
  const day = parsed.getUTCDate();
  const month = SHORT_MONTHS[parsed.getUTCMonth()];
  const year = parsed.getUTCFullYear();
  return `${day} ${month} ${year}`;
}

export function evaluateTargetEligibility(
  target: Pick<
    RecruitmentTarget,
    'age' | 'birthDate' | 'nationality' | 'secondNationality' | 'clubCountry'
  >,
  context: FifaEligibilityContext = {},
): TargetEligibilityResult {
  const { managedClubCountry = null, gameDateIso = null } = context;
  const nationalities = getTargetNationalities(target);
  const hasDualNationality = nationalities.length > 1;
  // Passport-based domestic status (preserved for DOMESTIC/EU_EEA/NON_EU/NO_WORK_PERMIT filters)
  const isDomestic = isDomesticTarget(target, managedClubCountry);
  const euPassport = hasEuEeaPassport(target);
  const isNonEu = nationalities.length > 0 && !euPassport;
  const noWorkPermit = needsNoWorkPermit(target, managedClubCountry);

  const exactAge = computeExactAgeOnDate(target.birthDate, gameDateIso);
  const fallbackAge =
    typeof target.age === 'number' && Number.isFinite(target.age) && target.age > 0
      ? Math.floor(target.age)
      : null;
  const effectiveAge = exactAge ?? fallbackAge;

  const normOriginClub = normalizeNationName(target.clubCountry);
  const hasOriginClubCountry = normOriginClub.length > 0;
  const isDomesticTransfer = hasOriginClubCountry
    ? isSameNation(target.clubCountry, managedClubCountry)
    : isDomestic;

  const isMinor = effectiveAge !== null && effectiveAge < ADULT_AGE;
  const isForeignMinor =
    isMinor &&
    (hasOriginClubCountry ? !isDomesticTransfer : nationalities.length > 0 && !isDomestic);
  const mayMoveAsEuMinor =
    isForeignMinor &&
    effectiveAge !== null &&
    effectiveAge >= EU_MINOR_AGE &&
    euPassport &&
    isEuEeaNation(target.clubCountry) &&
    isEuEeaNation(managedClubCountry);
  const mayMoveWithinUk =
    isForeignMinor &&
    effectiveAge !== null &&
    effectiveAge >= EU_MINOR_AGE &&
    UK_HOME_NATIONS.has(normOriginClub) &&
    UK_HOME_NATIONS.has(normalizeNationName(managedClubCountry));
  const isBlockedForeignU18 = isForeignMinor && !mayMoveAsEuMinor && !mayMoveWithinUk;

  const eligibleFromIso =
    isBlockedForeignU18 && target.birthDate ? computeEighteenthBirthdayIso(target.birthDate) : null;
  const eligibleFromLabel = eligibleFromIso ? formatJoinDateLabel(eligibleFromIso) : null;

  const shortBadgeLabel = isBlockedForeignU18
    ? eligibleFromLabel
      ? `Foreign U18 · Joins ${eligibleFromLabel}`
      : 'Foreign U18 · Blocked until 18'
    : null;

  const fifaMinorWarning = isBlockedForeignU18
    ? eligibleFromLabel
      ? `FIFA Art. 19: Cannot transfer abroad until 18th birthday (${eligibleFromLabel})`
      : 'FIFA Art. 19: Foreign U18 player cannot transfer abroad until turning 18.'
    : null;

  const secondNat =
    typeof target.secondNationality === 'string' && target.secondNationality.trim().length > 0
      ? target.secondNationality.trim()
      : null;

  let dualPassportNote: string | null = null;
  if (
    mayMoveAsEuMinor &&
    hasDualNationality &&
    secondNat &&
    !isEuEeaNation(target.nationality) &&
    isEuEeaNation(secondNat)
  ) {
    dualPassportNote = `Eligible via ${secondNat} dual passport (16+ EU rule)`;
  } else if (
    hasDualNationality &&
    secondNat &&
    !isWorkPermitFreeForClub(target.nationality, managedClubCountry) &&
    isWorkPermitFreeForClub(secondNat, managedClubCountry)
  ) {
    dualPassportNote = `Work-permit free via ${secondNat} dual passport`;
  } else if (
    hasDualNationality &&
    secondNat &&
    !isEuEeaNation(target.nationality) &&
    isEuEeaNation(secondNat)
  ) {
    dualPassportNote = `EU/EEA dual passport (${secondNat})`;
  }

  return {
    nationalities,
    hasDualNationality,
    isDomestic,
    hasEuEeaPassport: euPassport,
    isNonEu,
    needsNoWorkPermit: noWorkPermit,
    effectiveAge,
    isMinor,
    isForeignMinor,
    mayMoveAsEuMinor,
    isBlockedForeignU18,
    eligibleFromIso,
    eligibleFromLabel,
    shortBadgeLabel,
    fifaMinorWarning,
    dualPassportNote,
  };
}

export function normalizePassportFilter(raw: unknown): ShortlistPassportFilter {
  if (raw === 'DOMESTIC' || raw === 'EU_EEA' || raw === 'NON_EU' || raw === 'NO_WORK_PERMIT') {
    return raw;
  }
  return 'ALL';
}

export function formatPassportFilterLabel(filter: ShortlistPassportFilter): string {
  if (filter === 'DOMESTIC') return 'Domestic';
  if (filter === 'EU_EEA') return 'EU / EEA';
  if (filter === 'NON_EU') return 'Non-EU';
  if (filter === 'NO_WORK_PERMIT') return 'No Work Permit';
  return 'All Passports';
}

export function matchesPassportFilter(
  eligibility: TargetEligibilityResult,
  filter?: ShortlistPassportFilter,
): boolean {
  const normalized = normalizePassportFilter(filter);
  if (normalized === 'ALL') return true;
  if (normalized === 'DOMESTIC') return eligibility.isDomestic;
  if (normalized === 'EU_EEA') return eligibility.hasEuEeaPassport;
  if (normalized === 'NON_EU') return eligibility.isNonEu;
  return eligibility.needsNoWorkPermit;
}
