/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Zero-dependency standard FM27 backroom role checklist shared by
 * `staffOrgChart.ts`, `staffActionPlan.ts`, and `mobileClubHomeSummary.ts`
 * so the initial mobile shell never pulls the full staff ratings engine.
 */

export type StandardStaffDepartment = 'coaching' | 'scouting' | 'medical' | 'board';

/** Standard FM27 backroom jobs per department, used for the coverage checklist. */
export const STANDARD_STAFF_ROLES: Readonly<Record<StandardStaffDepartment, readonly string[]>> = {
  coaching: [
    'Manager',
    'Assistant Manager',
    'Coach',
    'Goalkeeping Coach',
    'Fitness Coach',
    'Set Piece Coach',
    'Head Of Youth Development',
  ],
  scouting: [
    'Director Of Football',
    'Technical Director',
    'Chief Scout',
    'Scout',
    'Recruitment Analyst',
    'Performance Analyst',
    'Loan Manager',
  ],
  medical: ['Head Physio', 'Physio', 'Doctor', 'Sports Scientist'],
  board: ['Chairperson', 'Managing Director', 'Director'],
};

const NON_BOARD_DEPARTMENTS: readonly StandardStaffDepartment[] = [
  'coaching',
  'scouting',
  'medical',
];

/**
 * Counts how many standard non-board club backroom roles have zero matching staff.
 * Exact case-insensitive match against `member.role` (matching `staffOrgChart.ts`).
 */
export function countMissingNonBoardStaffRoles(
  staff: ReadonlyArray<{ role?: string | null }>
): number {
  const filled = new Set(
    staff.map((m) => (m.role || '').trim().toLowerCase()).filter(Boolean)
  );
  let missing = 0;
  for (const dept of NON_BOARD_DEPARTMENTS) {
    for (const role of STANDARD_STAFF_ROLES[dept]) {
      if (!filled.has(role.toLowerCase())) {
        missing += 1;
      }
    }
  }
  return missing;
}
