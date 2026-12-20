import type { StaffRecord } from '../types/fm27';
import { clampAttributeValue, type StaffScoutingKnowledgeEntry } from '../types/fmSave';
import type { DecodedFmSavePayload } from './fmSaveHydrator';
import { MISSING_VALUE } from './squadViewHelpers';

function sanitizeStaffScoutingKnowledge(
  rawEntries: ReadonlyArray<StaffScoutingKnowledgeEntry> | null | undefined,
): StaffScoutingKnowledgeEntry[] | undefined {
  if (!Array.isArray(rawEntries) || rawEntries.length === 0) return undefined;
  const cleaned: StaffScoutingKnowledgeEntry[] = [];
  for (const entry of rawEntries) {
    if (!entry || typeof entry !== 'object') continue;
    const nation = typeof entry.nation === 'string' ? entry.nation.trim() : '';
    const rawPct = Number(entry.knowledgePct);
    if (!nation || !Number.isFinite(rawPct) || rawPct <= 0) continue;
    const knowledgePct = Math.min(100, Math.round(rawPct));
    cleaned.push({
      nation,
      nationId:
        typeof entry.nationId === 'number' && Number.isFinite(entry.nationId)
          ? entry.nationId
          : null,
      knowledgePct,
    });
    if (cleaned.length >= 5) break;
  }
  return cleaned.length > 0 ? cleaned : undefined;
}

/**
 * Turns the save's staff rows into directory records, filling unknown attribute
 * groups with a neutral 10 rather than inventing a rating.
 */
export function hydrateStaff(decoded: DecodedFmSavePayload): StaffRecord[] {
  const rawStaff = decoded.staff || [];
  const humanManagerName = (decoded.meta?.managerName || '').trim().toLowerCase();
  const hasMatchedHumanManager =
    Boolean(humanManagerName) &&
    rawStaff.some(
      (s) =>
        (s.role || '').trim().toLowerCase() === 'manager' &&
        (s.name || '').trim().toLowerCase() === humanManagerName,
    );

  return rawStaff.map((s, idx) => {
    const rawRole = s.role?.trim() || MISSING_VALUE;
    const isSecondaryClubManager =
      hasMatchedHumanManager &&
      rawRole.toLowerCase() === 'manager' &&
      (s.name || '').trim().toLowerCase() !== humanManagerName;
    const role = isSecondaryClubManager ? 'Reserve / Youth Manager' : rawRole;
    const scoutingKnowledge = sanitizeStaffScoutingKnowledge(s.scoutingKnowledge);

    return {
      id: `fm-staff-${s.uid || idx}`,
      uid: s.uid,
      name: s.name?.trim() || MISSING_VALUE,
      role,
      age:
        s.age !== null && s.age !== undefined && Number.isFinite(Number(s.age)) && Number(s.age) > 0
          ? Number(s.age)
          : NaN,
      nation: s.nation?.trim() || MISSING_VALUE,
      club: s.club || decoded.meta?.clubName || '',
      wagePw: typeof s.wagePw === 'number' && Number.isFinite(s.wagePw) ? s.wagePw : null,
      expires: s.expires?.trim() || MISSING_VALUE,
      secondaryJob: s.secondaryJob ?? null,
      jobRatings: s.jobRatings ?? null,
      ...(scoutingKnowledge ? { scoutingKnowledge } : {}),
      attributes: s.attributes || {
        attacking: clampAttributeValue(s.coachingAttacking ?? 10),
        defending: clampAttributeValue(s.coachingDefending ?? 10),
        fitness: 10,
        goalkeeping: 10,
        mental: 10,
        possession: 10,
        set_pieces: 10,
        tactical: clampAttributeValue(s.coachingTactical ?? 10),
        technical: 10,
        working_with_youngsters: 10,
        adaptability: 10,
        authority: 10,
        determination: 10,
        judging_player_ability: clampAttributeValue(s.judgingAbility ?? 10),
        judging_player_potential: clampAttributeValue(s.judgingPotential ?? 10),
        judging_staff_ability: 10,
        man_management: 10,
        motivating: 10,
        negotiating: 10,
        physiotherapy: 10,
        sports_science: 10,
        tactical_knowledge: 10,
        analysing_data: 10,
      },
    };
  });
}
