/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Staff Directory sorting helpers isolated from generic recruitment list sorting
 * so Transfers lazy chunks do not statically pull `shared-lazy-staff`.
 */

import type { StaffRecord } from '../types/fm27';
import {
  compareName,
  compareNullableNumber,
  comparePositiveNumber,
  type SortDirection,
  type SortOption,
} from './listSortHelpers';
import { getStaffHeadlineDisplay, staffContractDaysRemaining } from './staffRatings';

export type StaffSortKey = 'rating' | 'wage' | 'expiry' | 'age' | 'name';

export const STAFF_SORT_OPTIONS: readonly SortOption<StaffSortKey>[] = [
  { id: 'rating', label: 'Rating', defaultDir: 'desc' },
  { id: 'wage', label: 'Wage', defaultDir: 'desc' },
  { id: 'expiry', label: 'Contract Expiry', defaultDir: 'asc' },
  { id: 'age', label: 'Age', defaultDir: 'asc' },
  { id: 'name', label: 'Name', defaultDir: 'asc' },
];

export function sortStaffDirectory(
  staff: readonly StaffRecord[],
  sortBy: StaffSortKey,
  sortDir: SortDirection,
  saveDate?: string,
): StaffRecord[] {
  return [...staff].sort((a, b) => {
    let diff = 0;
    switch (sortBy) {
      case 'rating':
        diff = compareNullableNumber(
          getStaffHeadlineDisplay(a).stars,
          getStaffHeadlineDisplay(b).stars,
          sortDir,
        );
        break;
      case 'wage':
        diff = comparePositiveNumber(a.wagePw, b.wagePw, sortDir);
        break;
      case 'expiry':
        diff = compareNullableNumber(
          staffContractDaysRemaining(a.expires, saveDate),
          staffContractDaysRemaining(b.expires, saveDate),
          sortDir,
        );
        break;
      case 'age':
        diff = comparePositiveNumber(a.age, b.age, sortDir);
        break;
      case 'name':
        diff = compareName(a.name, b.name, sortDir);
        break;
    }
    if (diff !== 0) return diff;
    return compareName(a.name, b.name, 'asc');
  });
}
