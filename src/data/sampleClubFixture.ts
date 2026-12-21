/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Opt-in lazy sample club fixture loader imported ONLY via dynamic import()
 * when a user clicks "Try Sample Club". Enforces the Zero Raw CA/PA Guarantee
 * (only 1.0-5.0 star relative ability/potential ratings) and never persists to
 * browser storage.
 */

import type { MatchLogEntry, PlayerRecord, StaffRecord } from '../types/fm27';
import type { FormationPresetKey } from '../utils/bestXiSolver';
import { clearedCampaignState, type CampaignState } from '../utils/campaignState';

export interface SampleClubFixture {
  clubName: string;
  saveDate: string;
  nextFixture: string;
  leagueStandingSub: string;
  wageSpend: string;
  balance: string;
  activeShape: FormationPresetKey;
  players: PlayerRecord[];
  matches: MatchLogEntry[];
  staff?: StaffRecord[];
}

export const SAMPLE_CLUB_FIXTURE_URL = '/sample-club-fixture.json';

/** Builds an isolated in-memory demo campaign from the lazily loaded sample club fixture. */
export function campaignFromSampleClub(fixture: SampleClubFixture): CampaignState {
  return {
    ...clearedCampaignState(),
    players: fixture.players,
    matches: fixture.matches,
    staff: fixture.staff ?? [],
    saveDate: fixture.saveDate,
    nextFixture: fixture.nextFixture,
    leagueStandingSub: fixture.leagueStandingSub,
    wageSpend: fixture.wageSpend,
    balance: fixture.balance,
    clubName: fixture.clubName,
    activeShape: fixture.activeShape,
    isDemoMode: true,
  };
}

let cachedFixture: SampleClubFixture | null = null;

export function resetSampleClubFixtureCacheForTests(): void {
  cachedFixture = null;
}

export async function loadSampleClubFixture(): Promise<SampleClubFixture> {
  if (cachedFixture) return cachedFixture;
  const response = await fetch(SAMPLE_CLUB_FIXTURE_URL);
  if (!response.ok) {
    throw new Error(`Failed to load sample club fixture (${response.status})`);
  }
  cachedFixture = (await response.json()) as SampleClubFixture;
  return cachedFixture;
}
