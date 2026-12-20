import type { StaffAttributes, StaffRecord } from '../types/fm27';
import type { StaffScoutingKnowledgeEntry } from '../types/fmSave';
import { readValidAttribute } from './attributeValidity';
import type { DecodedFmSavePayload } from './fmSaveHydrator';
import { MISSING_VALUE } from './squadViewHelpers';

const STAFF_CA_PA_FORBIDDEN_KEYS = new Set(['ca', 'pa', 'current_ability', 'potential_ability']);

function sanitizeDecodedStaffAttributes(
  rawAttributes: unknown,
  legacyFallbacks: Partial<Record<keyof StaffAttributes, unknown>>,
): StaffAttributes {
  const cleaned: StaffAttributes = {};
  if (rawAttributes && typeof rawAttributes === 'object') {
    for (const [key, rawValue] of Object.entries(rawAttributes as Record<string, unknown>)) {
      if (STAFF_CA_PA_FORBIDDEN_KEYS.has(key)) continue;
      const valid = readValidAttribute(rawValue);
      if (valid !== null) {
        (cleaned as Record<string, number>)[key] = valid;
      }
    }
    return cleaned;
  }

  for (const [key, rawValue] of Object.entries(legacyFallbacks)) {
    const valid = readValidAttribute(rawValue);
    if (valid !== null) {
      (cleaned as Record<string, number>)[key] = valid;
    }
  }
  return cleaned;
}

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
 * Turns the save's staff rows into directory records, validating decoded 1..20 attributes
 * and preserving unencoded or missing attributes as omitted rather than inventing 10 defaults.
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
      attributes: sanitizeDecodedStaffAttributes(s.attributes, {
        attacking: s.coachingAttacking,
        defending: s.coachingDefending,
        tactical: s.coachingTactical,
        judging_player_ability: s.judgingAbility,
        judging_player_potential: s.judgingPotential,
      }),
    };
  });
}
