import type { MatchLogEntry } from '../types/fm27';
import type { TeamMatchStat } from '../types/fmSave';
import { MISSING_VALUE, isPlaceholderValue } from './displayValue';
import { normalizeManagerNote, normalizeOpponentName } from './matchScopeHelpers';
import type { DecodedFmSaveMatch, DecodedFmSavePayload } from './fmSaveHydrator';

const isGenericCompetitionLabel = (label?: string | null): boolean =>
  !label ||
  /^(league\s*\/\s*cup|cup\s*\/\s*friendly|unclassified(?:\s+match)?|domestic\s+league|unknown)$/i.test(
    label.trim(),
  );

const MONTHS_BY_ABBR: Record<string, string> = {
  jan: '01',
  feb: '02',
  mar: '03',
  apr: '04',
  may: '05',
  jun: '06',
  jul: '07',
  aug: '08',
  sep: '09',
  oct: '10',
  nov: '11',
  dec: '12',
};

const normalizeOpponent = normalizeOpponentName;

const normalizeMatchDate = (raw?: string | null): string => {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  const iso = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) {
    return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
  }
  const dmySlash = trimmed.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmySlash) {
    return `${dmySlash[3]}-${dmySlash[2].padStart(2, '0')}-${dmySlash[1].padStart(2, '0')}`;
  }
  const dmyText = trimmed.match(/^(\d{1,2})\s+([a-zA-Z]{3})[a-zA-Z]*\s+(\d{4})$/);
  if (dmyText) {
    const month = MONTHS_BY_ABBR[dmyText[2].toLowerCase()];
    if (month) {
      return `${dmyText[3]}-${month}-${dmyText[1].padStart(2, '0')}`;
    }
  }
  return trimmed.toLowerCase();
};

export interface MatchLogBuildInput {
  decoded: DecodedFmSavePayload;
  currentMatches: MatchLogEntry[];
}

export interface MatchLogBuildResult {
  matches: MatchLogEntry[];
  newlyAddedCount: number;
}

/**
 * Builds the match log from the save's played matches.
 *
 * A match already in the log keeps the detail only a human could have entered
 * (report text, player of the match, watchpoints) and takes the score, date,
 * competition and any missing numbers from the save. A match the log has never
 * seen is added as a new entry with the numbers the save can prove.
 */
export function buildMatchLog({
  decoded,
  currentMatches,
}: MatchLogBuildInput): MatchLogBuildResult {
  // 2. Build honest Match Log from .fm save enriched with Group 2 teamMatchStats
  const teamStatsList = decoded.teamMatchStats || [];
  const findTeamMatchStat = (pm: DecodedFmSaveMatch): TeamMatchStat | undefined => {
    const pmDate = normalizeMatchDate(pm.dateIso || pm.dateDmy);
    const pmOpp = normalizeOpponent(pm.opponent);
    const pmIsHome = pm.venue === 'H';

    const dateConflicts = (ts: TeamMatchStat): boolean => {
      const tsDate = normalizeMatchDate(ts.date);
      return Boolean(pmDate && tsDate && tsDate !== pmDate);
    };

    if (pm.matchId) {
      const byId = teamStatsList.find(
        (ts) => Boolean(ts.matchId) && ts.matchId === pm.matchId && !dateConflicts(ts),
      );
      if (byId) return byId;
    }

    if (pmDate) {
      const byDate = teamStatsList.find((ts) => {
        const tsDate = normalizeMatchDate(ts.date);
        if (!tsDate || tsDate !== pmDate) return false;
        const tsOpp = normalizeOpponent(ts.opponent);
        if (pmOpp && tsOpp && tsOpp !== pmOpp) return false;
        return true;
      });
      if (byDate) return byDate;
    }

    return teamStatsList.find((ts) => {
      const tsDate = normalizeMatchDate(ts.date);
      if (pmDate && tsDate) return false;
      return Boolean(pmOpp) && normalizeOpponent(ts.opponent) === pmOpp && ts.isHome === pmIsHome;
    });
  };

  const findExistingMatchDetails = (pm: DecodedFmSaveMatch): MatchLogEntry | undefined => {
    const pmDate = normalizeMatchDate(pm.dateIso || pm.dateDmy);
    const safeOpp = normalizeOpponent(pm.opponent);
    const safeScore = (pm.score || '').replace(/\s+/g, '');
    if (!safeOpp) return undefined;

    return currentMatches.find((m) => {
      const mOpp = normalizeOpponent(m.opponent);
      if (mOpp !== safeOpp) return false;
      const mDate = normalizeMatchDate(m.date);
      if (pmDate && mDate) {
        return mDate === pmDate;
      }
      return (m.score || '').replace(/\s+/g, '') === safeScore && m.venue === pm.venue;
    });
  };

  let maxEventNum = currentMatches.reduce((max, m) => Math.max(max, m.eventNumber || 0), 0);

  // Build AET index from playerMatchStats (>= 100 minutes logged on match date)
  // so both newly-decoded saves and previously-cached payloads surface AET accurately.
  const aetOppsByDate = new Map<string, Set<string>>();
  const rawPlayerMatchStats = decoded.playerMatchStats || {};
  for (const entries of Object.values(rawPlayerMatchStats)) {
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) {
      if (!entry || typeof entry.minutes !== 'number' || entry.minutes < 100) continue;
      const dIso = (entry.date || '').trim();
      if (!dIso) continue;
      let oppSet = aetOppsByDate.get(dIso);
      if (!oppSet) {
        oppSet = new Set<string>();
        aetOppsByDate.set(dIso, oppSet);
      }
      oppSet.add((entry.opponent || '').trim().toLowerCase());
    }
  }

  const resolveWentToExtraTime = (pm: DecodedFmSaveMatch): boolean | undefined => {
    if (pm.wentToExtraTime) return true;
    const dIso = (pm.dateIso || '').trim();
    if (!dIso) return undefined;
    const oppSet = aetOppsByDate.get(dIso);
    if (!oppSet || oppSet.size === 0) return undefined;
    const pmOpp = (pm.opponent || '').trim().toLowerCase();
    if (!pmOpp || oppSet.has('')) return true;
    for (const o of oppSet) {
      if (o === pmOpp || (o.length >= 4 && (o.includes(pmOpp) || pmOpp.includes(o)))) {
        return true;
      }
    }
    return undefined;
  };

  const chronologicalPlayed = [...decoded.playedMatches].reverse();
  let newlyAddedCount = 0;
  const fmHydratedMatches: MatchLogEntry[] = [];

  for (const pm of chronologicalPlayed) {
    const dateKey = (pm.dateDmy || pm.dateIso || '').trim();
    const safeOpp = pm.opponent || 'Opponent';
    const safeScore = pm.score || '0 - 0';
    const oppKey = safeOpp.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!dateKey) continue;

    const tms = findTeamMatchStat(pm);
    const enrichedXgFor = pm.xGFor ?? tms?.xgFor ?? null;
    const enrichedXgAgainst = pm.xGAgainst ?? tms?.xgAgainst ?? null;
    const enrichedPoss = pm.possession ?? tms?.possession ?? null;
    const enrichedPass = pm.passCompletion ?? tms?.passCompletion ?? null;
    const enrichedShots =
      pm.shotsFor ||
      (tms && tms.shots !== null
        ? tms.shotsOnTarget !== null
          ? `${tms.shots} (${tms.shotsOnTarget})`
          : String(tms.shots)
        : MISSING_VALUE);
    const wentToExtraTime = resolveWentToExtraTime(pm);

    const decodedComp = (pm.competition || '').trim();
    const resolvedCompetition =
      decodedComp && !isGenericCompetitionLabel(decodedComp)
        ? decodedComp
        : decodedComp || 'Friendly';

    const existing = findExistingMatchDetails(pm);
    if (existing) {
      const nextComp = !isGenericCompetitionLabel(decodedComp)
        ? decodedComp
        : isGenericCompetitionLabel(existing.competition)
          ? resolvedCompetition
          : existing.competition;
      const preservedManagerNote = normalizeManagerNote(existing.managerNote);
      const preservedMatchOfTheSeason = existing.isMatchOfTheSeason === true;
      const {
        managerNote: _ignoredManagerNote,
        isMatchOfTheSeason: _ignoredMatchOfTheSeason,
        ...existingWithoutNote
      } = existing;
      fmHydratedMatches.push({
        ...existingWithoutNote,
        date: dateKey,
        competition: nextComp,
        score: safeScore,
        result: pm.result,
        ...(existing.formation ? { formation: existing.formation } : {}),
        ...(preservedManagerNote ? { managerNote: preservedManagerNote } : {}),
        ...(preservedMatchOfTheSeason ? { isMatchOfTheSeason: true } : {}),
        wentToExtraTime: wentToExtraTime ?? existing.wentToExtraTime,
        xGFor: existing.xGFor ?? enrichedXgFor,
        xGAgainst: existing.xGAgainst ?? enrichedXgAgainst,
        possession: existing.possession ?? enrichedPoss,
        passCompletion: existing.passCompletion ?? enrichedPass,
        shotsFor: !isPlaceholderValue(existing.shotsFor) ? existing.shotsFor : enrichedShots,
        source: 'FM_SAVE',
      });
      continue;
    }

    newlyAddedCount++;
    maxEventNum++;
    fmHydratedMatches.push({
      id: `fm-match-${dateKey}-${oppKey}`,
      eventNumber: maxEventNum,
      date: dateKey,
      competition: resolvedCompetition,
      opponent: safeOpp,
      venue: pm.venue,
      result: pm.result,
      score: safeScore,
      ...(wentToExtraTime ? { wentToExtraTime: true } : {}),
      xGFor: enrichedXgFor,
      xGAgainst: enrichedXgAgainst,
      possession: enrichedPoss,
      passCompletion: enrichedPass,
      shotsFor: enrichedShots,
      shotsAgainst: pm.shotsAgainst || MISSING_VALUE,
      cccFor: pm.cccFor ?? null,
      cccAgainst: pm.cccAgainst ?? null,
      goalTimeline: 'Result & scoreline decoded directly from .fm save',
      potm: 'Attach Data Hub screenshot for match report',
      defensiveWatchpoints: pm.distanceKm ? `Team distance: ${pm.distanceKm} km` : MISSING_VALUE,
      tacticalAudit: `Verified directly from ${decoded.meta.fileName || decoded.meta.saveName || '.fm save'} (${pm.result} ${safeScore}${wentToExtraTime ? ' AET' : ''}${enrichedXgFor !== null ? `, xG ${enrichedXgFor.toFixed(2)}-${(enrichedXgAgainst ?? 0).toFixed(2)}` : ''}).`,
      source: 'FM_SAVE',
    });
  }

  const fmNewestFirst = [...fmHydratedMatches].reverse();
  if (decoded.playedMatches.length >= 4) {
    return { matches: fmNewestFirst, newlyAddedCount };
  }
  // A short save can hold only the most recent matches, so older log rows stay.
  // A match the save does hold takes the save's numbers, as it does for a full log.
  const fmIds = new Set(fmNewestFirst.map((fm) => fm.id));
  return {
    matches: [...fmNewestFirst, ...currentMatches.filter((cm) => !fmIds.has(cm.id))],
    newlyAddedCount,
  };
}
