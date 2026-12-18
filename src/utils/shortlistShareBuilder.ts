/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure visible-only shortlist target resolver for ShareReportModal exports and
 * v2 shortlist share links. Never reads or emits raw CA, raw PA, or hidden attributes.
 */

import type { PlayerRecord, ShortlistRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import {
  DEFAULT_CURRENCY_SYMBOL,
  MISSING_VALUE,
  formatClubMoney,
  type CurrencySymbol,
} from './formatting';
import { IN_POSSESSION_ROLES, scorePlayerForFm27Role } from './fm27RoleMatcher';
import type { ShortlistCsvRowInput } from './reportExport';
import type { ShortlistShareTargetInput } from './shareSummary';

export interface ResolvedShortlistOption {
  id: string;
  name: string;
  description: string;
  targets: ShortlistShareTargetInput[];
  csvRows: ShortlistCsvRowInput[];
}

function formatTargetContract(target: RecruitmentTarget): string {
  if (target.isFreeAgent) return 'Free Agent';
  if (target.expires && target.expires.trim()) return target.expires.trim();
  if (
    typeof target.contractExpiryMonths === 'number' &&
    Number.isFinite(target.contractExpiryMonths) &&
    target.contractExpiryMonths > 0
  ) {
    return `${Math.round(target.contractExpiryMonths)}m left`;
  }
  return MISSING_VALUE;
}

function formatTargetFee(target: RecruitmentTarget, currency: CurrencySymbol): string {
  if (target.isFreeAgent) return 'Free';
  if (target.isLoanCandidate) return 'Loan';
  if (
    typeof target.transferValue === 'number' &&
    Number.isFinite(target.transferValue) &&
    target.transferValue > 0
  ) {
    return formatClubMoney(target.transferValue, currency);
  }
  return 'Undisclosed';
}

function inferBestIpRoleForAttrs(
  position: string,
  attrs: Partial<PlayerRecord['attributes']> | undefined,
): { role: string; fitPct: number | null } {
  const safeAttrs: Record<string, number> = {};
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (typeof v === 'number' && Number.isFinite(v) && v >= 1 && v <= 20) {
        safeAttrs[k] = v;
      }
    }
  }
  if (Object.keys(safeAttrs).length === 0) {
    return { role: position || MISSING_VALUE, fitPct: null };
  }
  const pseudoPlayer = {
    id: 'share-target',
    name: 'Target',
    position: position || 'MC',
    attributes: safeAttrs as PlayerRecord['attributes'],
  } as PlayerRecord;

  let bestRole = '';
  let bestScore = -1;
  for (const role of IN_POSSESSION_ROLES) {
    const score = scorePlayerForFm27Role(pseudoPlayer, role);
    if (score !== null && score > bestScore) {
      bestScore = score;
      bestRole = role.name;
    }
  }
  return bestRole
    ? { role: bestRole, fitPct: Math.max(0, Math.min(100, Math.round(bestScore))) }
    : { role: position || MISSING_VALUE, fitPct: null };
}

function inferVerdictTier(target: RecruitmentTarget, fitPct: number | null): string {
  if (target.isFreeAgent && (fitPct === null || fitPct >= 75)) return 'Free Gem';
  if (target.isLoanCandidate) return 'Loan Option';
  if (fitPct !== null) {
    if (fitPct >= 82) return 'Priority';
    if (fitPct >= 74) return 'Strong Fit';
    if (fitPct >= 66) return 'Watchlist';
    return 'Depth Option';
  }
  if (target.shortlistOrigin === 'manual_tracked') return 'Tracked';
  if (target.shortlistOrigin === 'save_market_scan') {
    if (target.marketCohort === 'release_clause') return 'Release Clauses';
    if (target.marketCohort === 'surplus_pool') return 'Surplus / League Pool';
    return 'Expiring Market';
  }
  return 'Shortlisted';
}

function recruitmentTargetToShareItem(
  target: RecruitmentTarget,
  currency: CurrencySymbol,
): { share: ShortlistShareTargetInput; csv: ShortlistCsvRowInput } {
  const best = inferBestIpRoleForAttrs(target.primaryPosition, target.attributes);
  const tierLabel = inferVerdictTier(target, best.fitPct);
  const feeLabel = formatTargetFee(target, currency);
  const contractLabel = formatTargetContract(target);
  const currentClub =
    target.currentClub?.trim() || (target.isFreeAgent ? 'Free Agent' : MISSING_VALUE);

  const share: ShortlistShareTargetInput = {
    name: target.name,
    position: target.primaryPosition || MISSING_VALUE,
    age: typeof target.age === 'number' && Number.isFinite(target.age) ? target.age : null,
    currentClub,
    tierLabel,
    bestIpRole: best.role,
    ipRoleFitPct: best.fitPct,
    feeLabel,
    contractLabel,
  };

  const csv: ShortlistCsvRowInput = {
    name: share.name,
    position: share.position,
    age: share.age,
    nationality: target.nationality || MISSING_VALUE,
    currentClub: share.currentClub,
    tierLabel: share.tierLabel,
    bestIpRole: share.bestIpRole,
    ipRoleFitPct: share.ipRoleFitPct,
    personality: target.personality || MISSING_VALUE,
    feeLabel: share.feeLabel,
    expectedWagePw:
      typeof target.currentWagePw === 'number' && target.currentWagePw > 0
        ? target.currentWagePw
        : null,
    contractLabel: share.contractLabel,
    headline: `${share.position} · ${share.tierLabel}`,
  };

  return { share, csv };
}

function squadPlayerToShareItem(
  player: PlayerRecord,
  clubName: string,
): { share: ShortlistShareTargetInput; csv: ShortlistCsvRowInput } {
  const best = player.ipRole
    ? {
        role: player.ipRole,
        fitPct: inferBestIpRoleForAttrs(player.position, player.attributes).fitPct,
      }
    : inferBestIpRoleForAttrs(player.position, player.attributes);
  const tierLabel = player.status || 'Squad';
  const contractLabel = player.expires || MISSING_VALUE;
  const currentClub = clubName || 'Managed Squad';

  const share: ShortlistShareTargetInput = {
    name: player.name,
    position: player.position || MISSING_VALUE,
    age: typeof player.age === 'number' && Number.isFinite(player.age) ? player.age : null,
    currentClub,
    tierLabel,
    bestIpRole: best.role,
    ipRoleFitPct: best.fitPct,
    feeLabel: 'In-Squad',
    contractLabel,
  };

  const csv: ShortlistCsvRowInput = {
    name: share.name,
    position: share.position,
    age: share.age,
    nationality: player.nation || MISSING_VALUE,
    currentClub: share.currentClub,
    tierLabel: share.tierLabel,
    bestIpRole: share.bestIpRole,
    ipRoleFitPct: share.ipRoleFitPct,
    personality: player.personality || MISSING_VALUE,
    feeLabel: share.feeLabel,
    expectedWagePw: player.wagePw > 0 ? player.wagePw : null,
    contractLabel: share.contractLabel,
    headline: player.notes || `${share.position} · ${share.bestIpRole}`,
  };

  return { share, csv };
}

/**
 * Resolves all shareable shortlist options (saved custom shortlists plus an
 * in-game/tracked targets fallback when available) using visible-only fields.
 */
export function buildShareableShortlistOptions(input: {
  shortlists: ReadonlyArray<ShortlistRecord>;
  recruitmentTargets: ReadonlyArray<RecruitmentTarget>;
  players: ReadonlyArray<PlayerRecord>;
  clubName: string;
  currency?: CurrencySymbol;
}): ResolvedShortlistOption[] {
  const currency = input.currency ?? DEFAULT_CURRENCY_SYMBOL;
  const targetByKey = new Map<string, RecruitmentTarget>();
  for (const target of input.recruitmentTargets) {
    if (target.uid > 0) targetByKey.set(String(target.uid), target);
    targetByKey.set(target.name.toLowerCase(), target);
  }
  const playerById = new Map<string, PlayerRecord>();
  for (const player of input.players) {
    playerById.set(player.id, player);
    if (player.uid && player.uid > 0) playerById.set(String(player.uid), player);
    playerById.set(player.name.toLowerCase(), player);
  }

  const options: ResolvedShortlistOption[] = input.shortlists.map((list) => {
    const targets: ShortlistShareTargetInput[] = [];
    const csvRows: ShortlistCsvRowInput[] = [];
    const seen = new Set<string>();

    for (const rawId of list.playerIds) {
      const key = String(rawId);
      const target = targetByKey.get(key) ?? targetByKey.get(key.toLowerCase());
      if (target) {
        const dedupeKey = target.uid > 0 ? `t:${target.uid}` : `t:${target.name.toLowerCase()}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        const mapped = recruitmentTargetToShareItem(target, currency);
        targets.push(mapped.share);
        csvRows.push(mapped.csv);
        continue;
      }
      const player = playerById.get(key) ?? playerById.get(key.toLowerCase());
      if (player) {
        const dedupeKey = `p:${player.id}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        const mapped = squadPlayerToShareItem(player, input.clubName);
        targets.push(mapped.share);
        csvRows.push(mapped.csv);
      }
    }

    return {
      id: list.id,
      name: list.name || 'Saved Shortlist',
      description: list.description || '',
      targets,
      csvRows,
    };
  });

  if (input.recruitmentTargets.length > 0) {
    const mapped = input.recruitmentTargets.map((target) =>
      recruitmentTargetToShareItem(target, currency),
    );
    options.push({
      id: '__in_game_targets__',
      name: 'In-Game & Tracked Targets',
      description: 'Active recruitment targets from the loaded save',
      targets: mapped.map((m) => m.share),
      csvRows: mapped.map((m) => m.csv),
    });
  }

  return options;
}
