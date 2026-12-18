/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { parseFmDate } from './fmDate';

export type StaffJobEligibility = 'coaching' | 'recruitment' | 'medical' | 'board';
export type StaffDepartmentGroup = 'coaching' | 'scouting' | 'medical' | 'board';

const MEDICAL_ROLE_RE = /physio|doctor|medic|sport\w*\s*scien|rehab/;
const RECRUITMENT_ROLE_RE =
  /scout|recruit|director of football|technical director|loan manager|analyst|data/;
const COACHING_ROLE_RE =
  /manager|assistant|coach|goalkeep|fitness|set.?piece|head of youth|hoyd|u21|u19|u18/;
const BOARD_ROLE_RE =
  /\b(chairperson|chairman|owner|president|managing director|board director|board member)\b/;

/** Board / Executive roles are club leadership, never a coaching, scouting, or medical post. */
export function isBoardExecutiveRole(role: string | null | undefined): boolean {
  return BOARD_ROLE_RE.test((role || '').toLowerCase());
}

/**
 * Classifies a staff member's job eligibility purely from their role string.
 * Returns `null` when the role string does not match a known pattern so callers
 * with attributes can fall back to attribute-based classification.
 */
export function resolveStaffRoleEligibility(
  role: string | null | undefined,
): StaffJobEligibility | null {
  const normalized = (role || '').toLowerCase();
  // Board first: a Managing Director is leadership, not a Manager or a Technical Director.
  if (isBoardExecutiveRole(normalized)) return 'board';
  if (MEDICAL_ROLE_RE.test(normalized)) return 'medical';
  if (RECRUITMENT_ROLE_RE.test(normalized)) return 'recruitment';
  if (COACHING_ROLE_RE.test(normalized)) return 'coaching';
  return null;
}

/**
 * Pure role-based department classifier for lightweight search indexing where
 * staff attributes are not loaded (defaults unrecognised roles to `'coaching'`).
 */
export function classifyStaffRoleDepartment(role: string | null | undefined): StaffDepartmentGroup {
  const eligibility = resolveStaffRoleEligibility(role) ?? 'coaching';
  return eligibility === 'recruitment' ? 'scouting' : eligibility;
}

/**
 * Window used to flag staff contracts that need attention (about 6 months).
 * Kept in sync with the Staff tab badge and the Analyst briefing.
 */
export const STAFF_CONTRACT_EXPIRY_WINDOW_DAYS = 190;

/**
 * Days between the save date and a staff contract expiry. Null when either date cannot be
 * parsed, so a caller can show "unknown" instead of falling back to wall-clock time. Shares
 * the same parser and reference date as `isStaffContractExpiringSoon`.
 */
export function staffContractDaysRemaining(
  expires: string | undefined,
  saveDate?: string,
): number | null {
  const parsedExp = parseFmDate(expires);
  if (!parsedExp) return null;
  const refDate = parseFmDate(saveDate, { allowBareYear: false });
  if (!refDate) return null;
  return Math.round((parsedExp.getTime() - refDate.getTime()) / (1000 * 60 * 60 * 24));
}

/**
 * Flags staff contracts expiring within STAFF_CONTRACT_EXPIRY_WINDOW_DAYS of the save date.
 * Returns false when either `expires` or `saveDate` is missing or unparseable.
 */
export function isStaffContractExpiringSoon(
  expires: string | undefined,
  saveDate?: string,
): boolean {
  const refDate = parseFmDate(saveDate, { allowBareYear: false });
  if (!refDate) return false;
  const parsedExp = parseFmDate(expires);
  if (!parsedExp) return false;
  const diffDays = (parsedExp.getTime() - refDate.getTime()) / (1000 * 60 * 60 * 24);
  return diffDays <= STAFF_CONTRACT_EXPIRY_WINDOW_DAYS;
}
