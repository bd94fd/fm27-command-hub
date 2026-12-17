/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Companion store registry for v3 campaign backups (R238, R336).
 * Keeps zero heavy runtime imports so fmStorage.ts stays within startup bundle
 * budgets; key parity with all 10 source modules is locked in companionStores.test.ts.
 */

import { resolveBrowserStorage, type StorageLike } from '../utils/browserStorage';
import { publishCrossTabUpdate } from './crossTabSync';
import type { ChatTurnPayload, StoredClubChatRecord } from './chatStorage';
import type {
  PersonalPlaybook,
  PersonalPlaybookRule,
  PersonalPlaybookStore,
} from '../utils/personalPlaybook';
import type { PlanMove, PlanMoveKind, PlanPositionGroup } from '../utils/transferPlan';
import type { ContractPlanDecisions } from './contractPlan';
import type { ContractDecision } from '../utils/contractExpiryCentre';
import type {
  AgentQuoteDealType,
  AgentQuoteInterest,
  ShortlistAgentQuote,
  ShortlistAgentQuoteMap,
} from '../utils/shortlistAgentQuotes';
import type { ClubDnaPillarWeights } from '../utils/clubDnaEngine';
import type { ProgressionSnapshot } from '../utils/progressionDiff';
import type { PersistedMatchdayCompanionState } from '../utils/matchdayCompanionState';
import type { ShortlistFilterPreset } from '../utils/shortlistFilterPresets';
import type { RecruitmentTarget } from '../types/fmSave';
import type {
  AttributeFilterRule,
  NumericRangeFilter,
  PlayerAttributeFilterKey,
  RoleMatchMode,
} from '../utils/playerFilterPredicates';
import type {
  ShortlistFilterKey,
  ShortlistNumericRangeFilters,
} from '../utils/shortlistFilterEngine';

export interface PersistedChatHistoryPayload {
  version: 1;
  clubs: Record<string, StoredClubChatRecord>;
}

export interface PersistedTransferPlanPayload {
  version: 1;
  moves: PlanMove[];
}

export interface PersistedContractPlanPayload {
  v: 1;
  clubs: Record<string, ContractPlanDecisions>;
}

export interface CompanionStoresBackup {
  chatHistory?: PersistedChatHistoryPayload;
  personalPlaybook?: PersonalPlaybookStore;
  transferPlan?: PersistedTransferPlanPayload;
  contractPlan?: PersistedContractPlanPayload;
  shortlistAgentQuotes?: ShortlistAgentQuoteMap;
  clubDnaWeights?: ClubDnaPillarWeights;
  progressionArchive?: ProgressionSnapshot[];
  matchdayCompanion?: PersistedMatchdayCompanionState;
  shortlistFilterPresets?: ShortlistFilterPreset[];
  importedScoutingTargets?: RecruitmentTarget[];
}

export type CompanionStoreId = keyof CompanionStoresBackup;

export interface CompanionStoreEntry {
  id: CompanionStoreId;
  storageKey: string;
  label: string;
}

/**
 * Canonical registry of all ten user-authored localStorage companion stores
 * bundled in v3 backups and atomically replaced on restore.
 */
export const COMPANION_STORE_REGISTRY: readonly CompanionStoreEntry[] = [
  {
    id: 'chatHistory',
    storageKey: 'fm27_command_hub_chat_history_v1',
    label: 'Analyst chat history',
  },
  {
    id: 'personalPlaybook',
    storageKey: 'fm27_personal_playbook_v1',
    label: 'Personal playbooks',
  },
  {
    id: 'transferPlan',
    storageKey: 'fm27_command_hub_transfer_plan_v1',
    label: 'Transfer plan',
  },
  {
    id: 'contractPlan',
    storageKey: 'fm27_contract_plan_v1',
    label: 'Contract decisions',
  },
  {
    id: 'shortlistAgentQuotes',
    storageKey: 'fm27_shortlist_agent_quotes_v1',
    label: 'Shortlist agent quotes',
  },
  {
    id: 'clubDnaWeights',
    storageKey: 'fm27_club_dna_weights_v3',
    label: 'Club DNA weights',
  },
  {
    id: 'progressionArchive',
    storageKey: 'fm27_command_hub_progression_archive_v1',
    label: 'Progression archive',
  },
  {
    id: 'matchdayCompanion',
    storageKey: 'fm27_command_hub_matchday_companion_v1',
    label: 'Matchday companion',
  },
  {
    id: 'shortlistFilterPresets',
    storageKey: 'fm27_shortlist_filter_presets_v1',
    label: 'Shortlist filter presets',
  },
  {
    id: 'importedScoutingTargets',
    storageKey: 'fm27_imported_scouting_targets_v1',
    label: 'Imported scouting targets',
  },
] as const;

export interface CompanionStoresSummary {
  transferPlanMoves: number;
  contractDecisions: number;
  customPlaybooks: number;
  hasCustomDna: boolean;
  analystChatTurns: number;
  agentQuotes: number;
  progressionSnapshots: number;
  matchdayChecklists: number;
  shortlistFilterPresets: number;
  importedScoutingTargets: number;
}

const DEFAULT_PLAYBOOK_ID = 'bobby-playbook-v2';
const BUILT_IN_PLAYBOOK_IDS = new Set([
  'bobby-playbook-v2',
  'high-press-youth',
  'pragmatic-counter',
  'possession-control',
]);
const DEFAULT_DNA_WEIGHTS: ClubDnaPillarWeights = {
  physicalIntensity: 35,
  technicalSecurity: 25,
  tacticalDiscipline: 25,
  aerialDominance: 15,
};

const VALID_PLAN_KINDS = new Set<PlanMoveKind>(['sign', 'sell', 'release', 'wage']);
const VALID_PLAN_GROUPS = new Set<PlanPositionGroup>(['GK', 'DEF', 'MID', 'FWD']);
const VALID_CONTRACT_DECISIONS = new Set<ContractDecision>(['renew', 'sell', 'release']);
const VALID_QUOTE_INTEREST = new Set<AgentQuoteInterest>([
  'interested',
  'unsure',
  'not_interested',
]);
const VALID_QUOTE_DEAL_TYPE = new Set<AgentQuoteDealType>(['free', 'loan_1yr', 'permanent']);
const CONTRACT_ROW_KEY_RE = /^(player|staff):[A-Za-z0-9_.:-]{1,120}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readCleanString(value: unknown, fallback: string, maxLen: number): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLen) : fallback;
}

function sanitizeStringArray(value: unknown, limit: number): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const cleaned = value
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .slice(0, limit);
  return cleaned.length > 0 ? cleaned : undefined;
}

function normalizeChatTurn(raw: unknown): ChatTurnPayload | null {
  if (!isRecord(raw)) return null;
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : null;
  const role = raw.role === 'user' || raw.role === 'assistant' ? raw.role : null;
  if (!id || !role) return null;

  const turn: ChatTurnPayload = { id, role };
  if (typeof raw.userText === 'string') turn.userText = raw.userText;
  const imageNames = sanitizeStringArray(raw.imageNames, 8);
  if (imageNames) turn.imageNames = imageNames;
  if (typeof raw.screenDetected === 'string') turn.screenDetected = raw.screenDetected;
  if (typeof raw.inGameDate === 'string') turn.inGameDate = raw.inGameDate;
  if (typeof raw.analysisMarkdown === 'string') turn.analysisMarkdown = raw.analysisMarkdown;
  const immediateClicks = sanitizeStringArray(raw.immediateClicks, 12);
  if (immediateClicks) turn.immediateClicks = immediateClicks;
  const followUpQuestions = sanitizeStringArray(raw.followUpQuestions, 8);
  if (followUpQuestions) turn.followUpQuestions = followUpQuestions;
  const sourceCitations = sanitizeStringArray(raw.sourceCitations, 10);
  if (sourceCitations) turn.sourceCitations = sourceCitations;
  if (typeof raw.chronicleTitle === 'string') turn.chronicleTitle = raw.chronicleTitle;
  if (typeof raw.chronicleOutcomeMetric === 'string') {
    turn.chronicleOutcomeMetric = raw.chronicleOutcomeMetric;
  }
  if (typeof raw.eventNumber === 'number' && Number.isFinite(raw.eventNumber)) {
    turn.eventNumber = raw.eventNumber;
  }
  const playerUpdatesApplied = sanitizeStringArray(raw.playerUpdatesApplied, 24);
  if (playerUpdatesApplied) turn.playerUpdatesApplied = playerUpdatesApplied;
  const accuracyWarnings = sanitizeStringArray(raw.accuracyWarnings, 12);
  if (accuracyWarnings) turn.accuracyWarnings = accuracyWarnings;
  return turn;
}

function normalizeChatHistory(raw: unknown): PersistedChatHistoryPayload | undefined {
  if (!isRecord(raw) || !isRecord(raw.clubs)) return undefined;
  const entries: StoredClubChatRecord[] = [];
  for (const [clubKey, entry] of Object.entries(raw.clubs)) {
    if (!clubKey.trim() || !isRecord(entry) || !Array.isArray(entry.turns)) continue;
    const turns = entry.turns
      .map(normalizeChatTurn)
      .filter((t): t is ChatTurnPayload => t !== null)
      .slice(-40);
    if (turns.length === 0) continue;
    entries.push({
      clubKey,
      updatedAt:
        typeof entry.updatedAt === 'string' && entry.updatedAt
          ? entry.updatedAt
          : new Date(0).toISOString(),
      turns,
    });
  }
  if (entries.length === 0) return undefined;
  entries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const clubs: Record<string, StoredClubChatRecord> = {};
  for (const item of entries.slice(0, 8)) {
    clubs[item.clubKey] = item;
  }
  return { version: 1, clubs };
}

function normalizePlaybookRule(raw: unknown, idx: number): PersonalPlaybookRule | null {
  if (!isRecord(raw)) return null;
  const title = readCleanString(raw.title, '', 120);
  const summary = readCleanString(raw.summary, '', 400);
  if (!title && !summary) return null;
  return {
    id: readCleanString(raw.id, `rule-${idx + 1}`, 60),
    section: readCleanString(raw.section, '', 100) || undefined,
    tag: readCleanString(raw.tag, 'CUSTOM RULE', 32),
    title: title || 'Custom Rule',
    summary: summary || title,
    inGameSetting: readCleanString(raw.inGameSetting, '', 260) || undefined,
  };
}

function normalizePersonalPlaybook(raw: unknown): PersonalPlaybookStore | undefined {
  if (!isRecord(raw)) return undefined;
  const customPlaybooks: PersonalPlaybook[] = [];
  if (Array.isArray(raw.customPlaybooks)) {
    for (const item of raw.customPlaybooks) {
      if (!isRecord(item)) continue;
      const id = readCleanString(item.id, '', 64);
      const name = readCleanString(item.name, '', 80);
      if (!id || !name) continue;
      const nonNegotiables = Array.isArray(item.nonNegotiables)
        ? item.nonNegotiables
            .map((entry) => readCleanString(entry, '', 180))
            .filter(Boolean)
            .slice(0, 8)
        : [];
      const rules = Array.isArray(item.rules)
        ? item.rules
            .map((rule, idx) => normalizePlaybookRule(rule, idx))
            .filter((rule): rule is PersonalPlaybookRule => rule !== null)
            .slice(0, 12)
        : [];
      customPlaybooks.push({
        id,
        name,
        subtitle: readCleanString(item.subtitle, 'Custom manager playbook', 200),
        source: 'custom',
        preferredShape: readCleanString(item.preferredShape, '4-3-3 DM Wide', 48),
        playingStyle: readCleanString(item.playingStyle, '', 360),
        clubAims: readCleanString(item.clubAims, '', 360),
        recruitmentPhilosophy: readCleanString(item.recruitmentPhilosophy, '', 360),
        nonNegotiables,
        rules,
        updatedAt: readCleanString(item.updatedAt, new Date().toISOString().slice(0, 10), 24),
      });
      if (customPlaybooks.length >= 12) break;
    }
  }
  const validIds = new Set<string>([...BUILT_IN_PLAYBOOK_IDS, ...customPlaybooks.map((p) => p.id)]);
  const requestedId = readCleanString(raw.activePlaybookId, DEFAULT_PLAYBOOK_ID, 64);
  const activePlaybookId = validIds.has(requestedId) ? requestedId : DEFAULT_PLAYBOOK_ID;
  if (customPlaybooks.length === 0 && activePlaybookId === DEFAULT_PLAYBOOK_ID) {
    return undefined;
  }
  return { activePlaybookId, customPlaybooks };
}

function normalizeTransferPlan(raw: unknown): PersistedTransferPlanPayload | undefined {
  const list = Array.isArray(raw)
    ? raw
    : isRecord(raw) && Array.isArray(raw.moves)
      ? raw.moves
      : null;
  if (!list) return undefined;
  const moves: PlanMove[] = [];
  for (let i = 0; i < list.length && moves.length < 40; i += 1) {
    const entry = list[i];
    if (!isRecord(entry)) continue;
    const kind = entry.kind;
    if (typeof kind !== 'string' || !VALID_PLAN_KINDS.has(kind as PlanMoveKind)) continue;
    const playerName = typeof entry.playerName === 'string' ? entry.playerName.trim() : '';
    if (!playerName) continue;
    const position =
      typeof entry.position === 'string' &&
      VALID_PLAN_GROUPS.has(entry.position as PlanPositionGroup)
        ? (entry.position as PlanPositionGroup)
        : 'MID';
    const playerId =
      typeof entry.playerId === 'string' && entry.playerId.trim() ? entry.playerId.trim() : null;
    const readNum = (v: unknown): number | null =>
      typeof v === 'number' && Number.isFinite(v) ? v : null;
    moves.push({
      id:
        typeof entry.id === 'string' && entry.id.trim()
          ? entry.id.trim()
          : `plan-restored-${i + 1}`,
      kind: kind as PlanMoveKind,
      playerId,
      playerName,
      position,
      age: readNum(entry.age),
      wagePw: readNum(entry.wagePw),
      fee: Math.abs(readNum(entry.fee) ?? 0),
      note: typeof entry.note === 'string' && entry.note.trim() ? entry.note.trim() : null,
    });
  }
  if (moves.length === 0) return undefined;
  return { version: 1, moves };
}

function normalizeContractPlan(raw: unknown): PersistedContractPlanPayload | undefined {
  if (!isRecord(raw) || !isRecord(raw.clubs)) return undefined;
  const clubs: Record<string, ContractPlanDecisions> = {};
  let totalDecisions = 0;
  for (const [clubKey, decisions] of Object.entries(raw.clubs)) {
    if (!clubKey || clubKey.length > 80 || !isRecord(decisions)) continue;
    const clean: ContractPlanDecisions = {};
    for (const [rowKey, decision] of Object.entries(decisions)) {
      if (
        !CONTRACT_ROW_KEY_RE.test(rowKey) ||
        typeof decision !== 'string' ||
        !VALID_CONTRACT_DECISIONS.has(decision as ContractDecision) ||
        (rowKey.startsWith('staff:') && decision === 'sell')
      ) {
        continue;
      }
      clean[rowKey] = decision as ContractDecision;
      totalDecisions += 1;
      if (Object.keys(clean).length >= 250) break;
    }
    if (Object.keys(clean).length > 0) {
      clubs[clubKey] = clean;
      if (Object.keys(clubs).length >= 12) break;
    }
  }
  if (totalDecisions === 0) return undefined;
  return { v: 1, clubs };
}

function normalizeShortlistAgentQuotes(raw: unknown): ShortlistAgentQuoteMap | undefined {
  if (!isRecord(raw)) return undefined;
  const result: ShortlistAgentQuoteMap = {};
  for (const entry of Object.values(raw)) {
    if (!isRecord(entry)) continue;
    const uid = entry.targetUid;
    if (typeof uid !== 'number' || !Number.isFinite(uid) || uid <= 0) continue;
    const interest = entry.interest;
    if (typeof interest !== 'string' || !VALID_QUOTE_INTEREST.has(interest as AgentQuoteInterest)) {
      continue;
    }
    const dealType = entry.dealType;
    if (
      typeof dealType !== 'string' ||
      !VALID_QUOTE_DEAL_TYPE.has(dealType as AgentQuoteDealType)
    ) {
      continue;
    }
    const parseNonNeg = (v: unknown): number | null =>
      typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : null;
    const clean: ShortlistAgentQuote = {
      targetUid: Math.round(uid),
      interest: interest as AgentQuoteInterest,
      dealType: dealType as AgentQuoteDealType,
      quotedWagePw: parseNonNeg(entry.quotedWagePw),
      quotedFee: parseNonNeg(entry.quotedFee),
      notes:
        typeof entry.notes === 'string' && entry.notes.trim()
          ? entry.notes.trim().slice(0, 180)
          : undefined,
      updatedAt:
        typeof entry.updatedAt === 'string' && entry.updatedAt.trim()
          ? entry.updatedAt.trim().slice(0, 24)
          : new Date().toISOString().slice(0, 10),
    };
    result[String(clean.targetUid)] = clean;
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

function normalizeClubDnaWeights(raw: unknown): ClubDnaPillarWeights | undefined {
  if (!isRecord(raw)) return undefined;
  const hasAnyNumeric =
    typeof raw.physicalIntensity === 'number' ||
    typeof raw.technicalSecurity === 'number' ||
    typeof raw.tacticalDiscipline === 'number' ||
    typeof raw.aerialDominance === 'number';
  if (!hasAnyNumeric) return undefined;
  const clamp = (val: unknown, fallback: number): number =>
    typeof val === 'number' && Number.isFinite(val) ? Math.max(0, Math.min(100, val)) : fallback;
  return {
    physicalIntensity: clamp(raw.physicalIntensity, DEFAULT_DNA_WEIGHTS.physicalIntensity),
    technicalSecurity: clamp(raw.technicalSecurity, DEFAULT_DNA_WEIGHTS.technicalSecurity),
    tacticalDiscipline: clamp(raw.tacticalDiscipline, DEFAULT_DNA_WEIGHTS.tacticalDiscipline),
    aerialDominance: clamp(raw.aerialDominance, DEFAULT_DNA_WEIGHTS.aerialDominance),
  };
}

function normalizeProgressionArchive(raw: unknown): ProgressionSnapshot[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const valid = raw
    .filter(
      (item): item is ProgressionSnapshot =>
        isRecord(item) && typeof item.saveDate === 'string' && isRecord(item.players),
    )
    .slice(-120);
  return valid.length > 0 ? valid : undefined;
}

function normalizeMatchdayCompanion(raw: unknown): PersistedMatchdayCompanionState | undefined {
  if (!isRecord(raw)) return undefined;
  const checkedByFixture: Record<string, Record<string, boolean>> = {};
  if (isRecord(raw.checkedByFixture)) {
    for (const [fixtureKey, map] of Object.entries(raw.checkedByFixture)) {
      if (!isRecord(map)) continue;
      const cleanMap: Record<string, boolean> = {};
      for (const [itemId, val] of Object.entries(map)) {
        if (val === true) cleanMap[itemId] = true;
      }
      if (Object.keys(cleanMap).length > 0) {
        checkedByFixture[fixtureKey] = cleanMap;
      }
    }
  }
  const fixtureOrder = (
    Array.isArray(raw.fixtureOrder)
      ? raw.fixtureOrder.filter(
          (k): k is string => typeof k === 'string' && Boolean(checkedByFixture[k]),
        )
      : Object.keys(checkedByFixture)
  ).slice(-5);
  const prunedChecked: Record<string, Record<string, boolean>> = {};
  for (const key of fixtureOrder) {
    if (checkedByFixture[key]) prunedChecked[key] = checkedByFixture[key];
  }
  const wakeLockEnabled = Boolean(raw.wakeLockEnabled);
  if (fixtureOrder.length === 0 && !wakeLockEnabled) return undefined;
  return {
    checkedByFixture: prunedChecked,
    fixtureOrder,
    wakeLockEnabled,
  };
}

function normalizeShortlistRange(raw: unknown): NumericRangeFilter {
  if (!isRecord(raw)) return { min: null, max: null };
  return {
    min: typeof raw.min === 'number' && Number.isFinite(raw.min) ? raw.min : null,
    max: typeof raw.max === 'number' && Number.isFinite(raw.max) ? raw.max : null,
  };
}

function normalizeShortlistRanges(raw: unknown): ShortlistNumericRangeFilters {
  const rec = isRecord(raw) ? raw : {};
  return {
    age: normalizeShortlistRange(rec.age),
    wage: normalizeShortlistRange(rec.wage),
    fee: normalizeShortlistRange(rec.fee),
    expiryMonths: normalizeShortlistRange(rec.expiryMonths),
  };
}

function normalizeShortlistFilterPresets(raw: unknown): ShortlistFilterPreset[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const presets: ShortlistFilterPreset[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    const id = readCleanString(entry.id, '', 80);
    const name = readCleanString(entry.name, '', 80);
    if (!id || !name) continue;
    const roleMatchMode: RoleMatchMode = entry.roleMatchMode === 'assigned' ? 'assigned' : 'fit';
    const roleFitMinPct =
      typeof entry.roleFitMinPct === 'number' && Number.isFinite(entry.roleFitMinPct)
        ? Math.max(1, Math.min(100, Math.round(entry.roleFitMinPct)))
        : 75;
    const attributeRules: AttributeFilterRule[] = [];
    if (Array.isArray(entry.attributeRules)) {
      for (let i = 0; i < entry.attributeRules.length && attributeRules.length < 30; i += 1) {
        const rule = entry.attributeRules[i];
        if (!isRecord(rule)) continue;
        if (typeof rule.key !== 'string' || !rule.key.startsWith('attr_')) continue;
        attributeRules.push({
          id: readCleanString(rule.id, `preset-attr-${i}`, 64),
          key: rule.key as PlayerAttributeFilterKey,
          min: typeof rule.min === 'number' && Number.isFinite(rule.min) ? rule.min : null,
          max: typeof rule.max === 'number' && Number.isFinite(rule.max) ? rule.max : null,
        });
      }
    }
    presets.push({
      id,
      name,
      tierFilter:
        typeof entry.tierFilter === 'string' && entry.tierFilter.trim()
          ? (entry.tierFilter.trim() as ShortlistFilterKey)
          : undefined,
      posFilter:
        typeof entry.posFilter === 'string' && entry.posFilter.trim()
          ? entry.posFilter.trim()
          : undefined,
      ranges: normalizeShortlistRanges(entry.ranges),
      ipRole: readCleanString(entry.ipRole, 'ALL', 80),
      oopRole: readCleanString(entry.oopRole, 'ALL', 80),
      roleMatchMode,
      roleFitMinPct,
      attributeRules,
      createdAt:
        typeof entry.createdAt === 'string' && entry.createdAt.trim()
          ? entry.createdAt.trim().slice(0, 40)
          : new Date(0).toISOString(),
    });
    if (presets.length >= 50) break;
  }
  return presets.length > 0 ? presets : undefined;
}

function normalizeImportedScoutingTargets(raw: unknown): RecruitmentTarget[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const targets = raw.filter(
    (item): item is RecruitmentTarget =>
      isRecord(item) && typeof item.name === 'string' && item.name.trim().length > 0,
  );
  return targets.length > 0 ? targets : undefined;
}

/**
 * Purely validates and normalizes a companionStores object from a v3 backup.
 */
export function normalizeCompanionStoresBackup(raw: unknown): CompanionStoresBackup {
  if (!isRecord(raw)) return {};
  const result: CompanionStoresBackup = {};
  const chatHistory = normalizeChatHistory(raw.chatHistory);
  if (chatHistory) result.chatHistory = chatHistory;
  const personalPlaybook = normalizePersonalPlaybook(raw.personalPlaybook);
  if (personalPlaybook) result.personalPlaybook = personalPlaybook;
  const transferPlan = normalizeTransferPlan(raw.transferPlan);
  if (transferPlan) result.transferPlan = transferPlan;
  const contractPlan = normalizeContractPlan(raw.contractPlan);
  if (contractPlan) result.contractPlan = contractPlan;
  const shortlistAgentQuotes = normalizeShortlistAgentQuotes(raw.shortlistAgentQuotes);
  if (shortlistAgentQuotes) result.shortlistAgentQuotes = shortlistAgentQuotes;
  const clubDnaWeights = normalizeClubDnaWeights(raw.clubDnaWeights);
  if (clubDnaWeights) result.clubDnaWeights = clubDnaWeights;
  const progressionArchive = normalizeProgressionArchive(raw.progressionArchive);
  if (progressionArchive) result.progressionArchive = progressionArchive;
  const matchdayCompanion = normalizeMatchdayCompanion(raw.matchdayCompanion);
  if (matchdayCompanion) result.matchdayCompanion = matchdayCompanion;
  const shortlistFilterPresets = normalizeShortlistFilterPresets(raw.shortlistFilterPresets);
  if (shortlistFilterPresets) result.shortlistFilterPresets = shortlistFilterPresets;
  const importedScoutingTargets = normalizeImportedScoutingTargets(raw.importedScoutingTargets);
  if (importedScoutingTargets) result.importedScoutingTargets = importedScoutingTargets;
  return result;
}

/**
 * Reads and normalizes all ten companion stores from browser storage for v3 backup export.
 */
export function readCompanionStoresForBackup(
  storage: StorageLike | null = resolveBrowserStorage(),
): CompanionStoresBackup {
  if (!storage) return {};
  const rawMap: Record<string, unknown> = {};
  for (const entry of COMPANION_STORE_REGISTRY) {
    try {
      const raw = storage.getItem(entry.storageKey);
      if (!raw) continue;
      rawMap[entry.id] = JSON.parse(raw);
    } catch {
      // Ignore corrupt/unreadable companion store entries during export
    }
  }
  return normalizeCompanionStoresBackup(rawMap);
}

function isCustomDna(weights: ClubDnaPillarWeights | undefined): boolean {
  if (!weights) return false;
  return (
    weights.physicalIntensity !== DEFAULT_DNA_WEIGHTS.physicalIntensity ||
    weights.technicalSecurity !== DEFAULT_DNA_WEIGHTS.technicalSecurity ||
    weights.tacticalDiscipline !== DEFAULT_DNA_WEIGHTS.tacticalDiscipline ||
    weights.aerialDominance !== DEFAULT_DNA_WEIGHTS.aerialDominance
  );
}

/**
 * Computes human-readable companion store counts for BackupRestoreConfirmModal.
 */
export function summarizeCompanionStores(
  stores: CompanionStoresBackup | undefined,
): CompanionStoresSummary | undefined {
  if (!stores) return undefined;
  const transferPlanMoves = stores.transferPlan?.moves.length ?? 0;
  const contractDecisions = stores.contractPlan
    ? Object.values(stores.contractPlan.clubs).reduce(
        (sum, clubMap) => sum + Object.keys(clubMap).length,
        0,
      )
    : 0;
  const customPlaybooks = stores.personalPlaybook?.customPlaybooks.length ?? 0;
  const hasCustomDna = isCustomDna(stores.clubDnaWeights);
  const analystChatTurns = stores.chatHistory
    ? Object.values(stores.chatHistory.clubs).reduce((sum, club) => sum + club.turns.length, 0)
    : 0;
  const agentQuotes = stores.shortlistAgentQuotes
    ? Object.keys(stores.shortlistAgentQuotes).length
    : 0;
  const progressionSnapshots = stores.progressionArchive?.length ?? 0;
  const matchdayChecklists = stores.matchdayCompanion?.fixtureOrder.length ?? 0;
  const shortlistFilterPresets = stores.shortlistFilterPresets?.length ?? 0;
  const importedScoutingTargets = stores.importedScoutingTargets?.length ?? 0;

  return {
    transferPlanMoves,
    contractDecisions,
    customPlaybooks,
    hasCustomDna,
    analystChatTurns,
    agentQuotes,
    progressionSnapshots,
    matchdayChecklists,
    shortlistFilterPresets,
    importedScoutingTargets,
  };
}

export function readCurrentCompanionStoresSummary(
  storage: StorageLike | null = resolveBrowserStorage(),
): CompanionStoresSummary {
  return (
    summarizeCompanionStores(readCompanionStoresForBackup(storage)) ?? {
      transferPlanMoves: 0,
      contractDecisions: 0,
      customPlaybooks: 0,
      hasCustomDna: false,
      analystChatTurns: 0,
      agentQuotes: 0,
      progressionSnapshots: 0,
      matchdayChecklists: 0,
      shortlistFilterPresets: 0,
      importedScoutingTargets: 0,
    }
  );
}

/**
 * Removes every companion store key listed in COMPANION_STORE_REGISTRY from
 * browser storage. Returns `false` if storage is unavailable or any removal
 * fails, while continuing to clear remaining keys.
 */
export function clearAllCompanionStores(
  storage: StorageLike | null = resolveBrowserStorage(),
): boolean {
  if (!storage) return false;
  let allCleared = true;
  for (const entry of COMPANION_STORE_REGISTRY) {
    try {
      storage.removeItem(entry.storageKey);
      publishCrossTabUpdate(entry.id);
    } catch (err) {
      allCleared = false;
      console.warn(`Failed to clear companion store "${entry.id}":`, err);
    }
  }
  return allCleared;
}

/**
 * Atomically replaces all ten companion stores in localStorage.
 * If any write or removal throws mid-restore, rolls back all ten keys to their
 * pre-restore values and returns false.
 */
export function replaceCompanionStores(
  stores: CompanionStoresBackup | undefined,
  storage: StorageLike | null = resolveBrowserStorage(),
): boolean {
  if (!storage) return false;
  const previous = new Map<string, string | null>();
  for (const entry of COMPANION_STORE_REGISTRY) {
    try {
      previous.set(entry.storageKey, storage.getItem(entry.storageKey));
    } catch {
      return false;
    }
  }

  try {
    for (const entry of COMPANION_STORE_REGISTRY) {
      const incoming = stores?.[entry.id];
      if (incoming !== undefined) {
        storage.setItem(entry.storageKey, JSON.stringify(incoming));
      } else {
        storage.removeItem(entry.storageKey);
      }
    }
    for (const entry of COMPANION_STORE_REGISTRY) {
      publishCrossTabUpdate(entry.id);
    }
    return true;
  } catch (err) {
    console.warn('Failed to write companion stores during backup restore; rolling back:', err);
    for (const entry of COMPANION_STORE_REGISTRY) {
      const prevValue = previous.get(entry.storageKey);
      try {
        if (prevValue !== null && prevValue !== undefined) {
          storage.setItem(entry.storageKey, prevValue);
        } else {
          storage.removeItem(entry.storageKey);
        }
      } catch {
        // Best-effort rollback per key
      }
    }
    return false;
  }
}
