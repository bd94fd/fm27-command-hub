/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { MatchLogEntry, PlayerRecord, StaffRecord } from '../types/fm27';
import type { ClubFinancesPanelData } from './clubFinances';
import type { SeasonRecapReport } from './seasonRecapAwards';
import type { EnrichedChronicleChapter } from './saveChronicle';
import { escapeHtml } from './formatting';
import { getRealShirtNumber } from './playerShirtNumber';
import { topPlayersByRating } from './shareSummary';

export {
  SHARE_MAX_SHORTLIST_TARGETS,
  SHARE_MAX_TACTIC_SLOTS,
  SHARE_TOKEN_MAX_LENGTH,
  buildClubSharePayloadV2,
  buildShareSummary,
  buildShortlistSharePayload,
  buildTacticsSharePayload,
  decodeSharePayload,
  decodeShareSummary,
  describeSharePayload,
  describeShareSummary,
  encodeSharePayloadWithBudget,
  encodeShareSummary,
  type ShareEncodeResult,
  type ShareMode,
  type SharePayload,
  type ShareShortlistTarget,
  type ShareSummary,
  type ShareTacticSlot,
  type ShareV2ClubPayload,
  type ShareV2ShortlistPayload,
  type ShareV2TacticsPayload,
} from './shareSummary';
import {
  DEFAULT_CURRENCY_SYMBOL,
  formatClubMoney,
  resolveCurrencySymbol,
  type CurrencySymbol,
} from './formatting';
import { classifyStaffDepartment } from './staffRatings';
import { staffContractDaysRemaining } from './staffContractHelpers';
import { canRenewPlayerContract, resolveClubWeeklyWageShare } from './loanSemantics';
import {
  countExpiringPlayerContracts,
  resolvePlayerContractMonthsLeft,
} from './contractExpiryHelper';

export type ReportKind =
  | 'squad'
  | 'staff'
  | 'matches'
  | 'finances'
  | 'contracts'
  | 'tactics'
  | 'shortlist'
  | 'season_recap'
  | 'save_chronicle';

export const REPORT_KINDS: ReportKind[] = [
  'squad',
  'staff',
  'matches',
  'finances',
  'contracts',
  'tactics',
  'shortlist',
  'season_recap',
  'save_chronicle',
];

export const REPORT_LABELS: Record<ReportKind, string> = {
  squad: 'Squad',
  staff: 'Staff',
  matches: 'Matches',
  finances: 'Finances',
  contracts: 'Contracts',
  tactics: 'Tactics',
  shortlist: 'Shortlist',
  season_recap: 'Season Recap',
  save_chronicle: 'Save Chronicle',
};

export interface TacticsReportSlotRow {
  slotId: string;
  label: string;
  playerName: string;
  position: string;
  ipRole: string;
  oopRole: string;
  ipFitPct: number | null;
  oopFitPct: number | null;
  combinedFitPct: number | null;
  abilityStars: number | null;
}

export interface TacticsReportData {
  formation: string;
  presetName: string;
  mentality: string;
  restDefenseStructure: string;
  restDefenseScore: number | null;
  avgFitPct: number | null;
  teamInstructions?: {
    inPossession: string[];
    inTransition: string[];
    outOfPossession: string[];
  };
  slots: TacticsReportSlotRow[];
}

export interface ShortlistReportData {
  name: string;
  description?: string;
  items: ReadonlyArray<ShortlistCsvRowInput>;
}

export interface ReportContext {
  clubName: string;
  saveDate: string;
  players: ReadonlyArray<PlayerRecord>;
  staff?: ReadonlyArray<StaffRecord>;
  matches?: ReadonlyArray<MatchLogEntry>;
  finances?: ClubFinancesPanelData | null;
  tactics?: TacticsReportData | null;
  shortlist?: ShortlistReportData | null;
  seasonRecap?: SeasonRecapReport | null;
  chronicleChapters?: ReadonlyArray<EnrichedChronicleChapter>;
  currencySymbol?: CurrencySymbol;
  isDemoMode?: boolean;
  isFastSync?: boolean;
  generatedAt?: Date;
}

const MISSING = '';

function cell(value: unknown): string {
  if (value === null || value === undefined) return MISSING;
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : MISSING;
  if (typeof value === 'string') return value;
  return String(value);
}

function num(value: number | null | undefined, digits = 0): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return MISSING;
  return value.toFixed(digits);
}

const CSV_FORMULA_PREFIX = /^[ \t\r\n\f\v]*[=+\-@\t\r]/;

/**
 * RFC 4180 quoting with spreadsheet formula-prefix neutralization:
 * non-number strings starting with =, +, -, @, tab, or CR (even after leading
 * ASCII whitespace) are prefixed with a single quote so spreadsheet apps treat
 * them as literal text rather than formulas.
 */
export function csvCell(value: unknown): string {
  const text = cell(value);
  const safe = typeof value !== 'number' && CSV_FORMULA_PREFIX.test(text) ? `'${text}` : text;
  if (!/["\t\r\n,]/.test(safe)) return safe;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function toCsv(rows: ReadonlyArray<ReadonlyArray<unknown>>): string {
  return rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
}

function withBom(csv: string): string {
  return `\uFEFF${csv}`;
}

/** The app shows `--` for a wage it does not have, so a CSV cell stays empty for those. */
function wageCell(value: unknown): number | string {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : '';
}

function contractMonthsLeft(player: PlayerRecord, saveDate?: string): string {
  const months = resolvePlayerContractMonthsLeft(player, saveDate);
  return months === null ? MISSING : String(months);
}

function staffDaysLeft(member: StaffRecord, saveDate: string): string {
  const days = staffContractDaysRemaining(member.expires, saveDate);
  return days === null ? MISSING : String(days);
}

export function buildSquadRows(
  players: ReadonlyArray<PlayerRecord>,
  saveDate?: string,
): Array<Array<string | number>> {
  const header = [
    'No',
    'Name',
    'Position',
    'Age',
    'Unit',
    'Status',
    'Apps',
    'Minutes',
    'Avg rating',
    'Goals',
    'Assists',
    'xG',
    'xA',
    'Ability',
    'Potential',
    'Wage/wk',
    'Contract expires',
    'Months left',
    'Nation',
  ];
  const rows = players.map((player) => [
    getRealShirtNumber(player) ?? '',
    player.name,
    player.position,
    player.age,
    player.squadUnit ?? MISSING,
    player.status,
    player.apps,
    num(player.minutes),
    num(player.rating, 2),
    num(player.goals),
    num(player.assists),
    num(player.xG, 2),
    num(player.xA, 2),
    num(player.ability, 1),
    num(player.potential, 1),
    wageCell(resolveClubWeeklyWageShare(player)),
    player.expires,
    contractMonthsLeft(player, saveDate),
    player.nation,
  ]);
  return [header, ...rows] as Array<Array<string | number>>;
}

export function buildStaffRows(
  staff: ReadonlyArray<StaffRecord>,
  saveDate = '',
): Array<Array<string | number>> {
  const header = [
    'Name',
    'Role',
    'Department',
    'Age',
    'Wage/wk',
    'Contract expires',
    'Days left',
    'Nation',
  ];
  const rows = staff.map((member) => [
    member.name,
    member.role,
    classifyStaffDepartment(member),
    member.age,
    wageCell(member.wagePw),
    member.expires,
    staffDaysLeft(member, saveDate),
    member.nation,
  ]);
  return [header, ...rows] as Array<Array<string | number>>;
}

export function buildMatchRows(
  matches: ReadonlyArray<MatchLogEntry>,
): Array<Array<string | number>> {
  const header = [
    'Date',
    'Competition',
    'Opponent',
    'Venue',
    'Result',
    'Score',
    'xG for',
    'xG against',
    'Possession %',
    'Shots for',
    'Shots against',
    'CCC for',
    'CCC against',
    'Pass %',
    'Player of the match',
  ];
  const rows = matches.map((match) => [
    match.date,
    match.competition,
    match.opponent,
    match.venue,
    match.result,
    match.score,
    num(match.xGFor, 2),
    num(match.xGAgainst, 2),
    num(match.possession),
    match.shotsFor,
    match.shotsAgainst,
    num(match.cccFor),
    num(match.cccAgainst),
    num(match.passCompletion),
    match.potm,
  ]);
  return [header, ...rows] as Array<Array<string | number>>;
}

export function buildFinanceRows(
  finances: ClubFinancesPanelData | null | undefined,
): Array<Array<string | number>> {
  const header = ['Section', 'Line', 'Value'];
  if (!finances) return [header];
  const rows: Array<Array<string | number>> = [
    ['Cash', 'Balance', finances.cash.balanceLabel],
    ['Cash', 'Monthly net', finances.cash.monthlyNetLabel],
    ['Cash', 'Runway', finances.cash.runwayLabel],
    ['Cash', 'Runway status', finances.cash.runwayStatus ?? 'Unknown'],
    ['Payroll', 'Wage bill', finances.payroll.clubPayrollLabel],
    ['Payroll', 'Wage budget', finances.payroll.wageBudgetLabel],
    ['Payroll', 'Wage headroom', finances.payroll.wageHeadroomLabel],
    ['Payroll', 'Compliance', finances.payroll.wageComplianceLabel],
    ['Payroll', 'Staff payroll', finances.payroll.staffPayrollLabel],
    ['Payroll', 'Squad wage subtotal', finances.payroll.squadWageSubtotalLabel],
  ];
  for (const deal of finances.sponsorships) {
    rows.push(['Sponsorship', deal.name, `${deal.annualValueLabel} until ${deal.expires}`]);
  }
  return [header, ...rows] as Array<Array<string | number>>;
}

export function buildContractRows(
  players: ReadonlyArray<PlayerRecord>,
  staff: ReadonlyArray<StaffRecord>,
  saveDate = '',
): Array<Array<string | number>> {
  const header = ['Type', 'Name', 'Position or role', 'Wage/wk', 'Contract expires', 'Time left'];
  const playerRows = players
    .filter((player) => canRenewPlayerContract(player))
    .map((player) => ({
      player,
      months: resolvePlayerContractMonthsLeft(player, saveDate),
    }))
    .filter((row): row is { player: PlayerRecord; months: number } => row.months !== null)
    .sort((a, b) => a.months - b.months)
    .map(({ player, months }) => [
      'Player',
      player.name,
      player.position,
      wageCell(resolveClubWeeklyWageShare(player)),
      player.expires,
      `${months} months`,
    ]);
  const staffRows = staff
    .map((member) => ({ member, days: staffContractDaysRemaining(member.expires, saveDate) }))
    .filter((row) => row.days !== null)
    .sort((a, b) => (a.days as number) - (b.days as number))
    .map(({ member, days }) => [
      'Staff',
      member.name,
      member.role,
      wageCell(member.wagePw),
      member.expires,
      `${days} days`,
    ]);
  return [header, ...playerRows, ...staffRows] as Array<Array<string | number>>;
}

export function buildTacticsRows(
  tactics: TacticsReportData | null | undefined,
): Array<Array<string | number>> {
  const header = [
    'Slot',
    'Player',
    'Pos',
    'Formation',
    'Preset',
    'Rest-Defence',
    'IP Role',
    'OOP Role',
    'IP Fit %',
    'OOP Fit %',
    'Role Fit %',
    'Stars',
  ];
  if (!tactics || tactics.slots.length === 0) return [header];
  const restDefLabel =
    tactics.restDefenseScore !== null
      ? `${tactics.restDefenseStructure} (${tactics.restDefenseScore}/100)`
      : tactics.restDefenseStructure;
  const rows = tactics.slots.map((slot) => [
    slot.label,
    slot.playerName || 'Unassigned',
    slot.position || MISSING,
    tactics.formation,
    tactics.presetName,
    restDefLabel,
    slot.ipRole,
    slot.oopRole,
    num(slot.ipFitPct),
    num(slot.oopFitPct),
    num(slot.combinedFitPct),
    slot.abilityStars !== null ? `${num(slot.abilityStars, 1)}★` : MISSING,
  ]);
  return [header, ...rows] as Array<Array<string | number>>;
}

export function buildSeasonRecapRows(
  recap: SeasonRecapReport | null | undefined,
): Array<Array<string | number>> {
  const header = ['Award', 'Winner', 'Position', 'Highlight', 'Rationale'];
  if (!recap || recap.awards.length === 0) return [header];
  const rows = recap.awards.map((award) => [
    award.title,
    award.winnerName,
    award.position ?? MISSING,
    award.statHighlight,
    award.rationale,
  ]);
  return [header, ...rows];
}

export function buildSaveChronicleRows(
  chapters: ReadonlyArray<EnrichedChronicleChapter>,
): Array<Array<string | number>> {
  const header = [
    'Chapter',
    'Kicker',
    'Date Range',
    'Pull Quote',
    'Record',
    'Milestones',
    'Narrative',
  ];
  if (chapters.length === 0) return [header];
  const rows = chapters.map((item) => [
    item.chapter.title || 'Untitled Chapter',
    item.chapter.kicker || MISSING,
    item.dateRangeLabel,
    item.chapter.pullQuote || MISSING,
    item.record.played > 0
      ? `${item.record.wins}-${item.record.draws}-${item.record.losses} (${item.record.goalsFor}:${item.record.goalsAgainst})`
      : MISSING,
    item.milestones.map((m) => m.label).join('; '),
    item.chapter.body || MISSING,
  ]);
  return [header, ...rows];
}

export function buildReportRows(
  kind: ReportKind,
  context: ReportContext,
): Array<Array<string | number>> {
  switch (kind) {
    case 'squad':
      return buildSquadRows(context.players, context.saveDate);
    case 'staff':
      return buildStaffRows(context.staff ?? [], context.saveDate);
    case 'matches':
      return buildMatchRows(context.matches ?? []);
    case 'finances':
      return buildFinanceRows(context.finances);
    case 'contracts':
      return buildContractRows(context.players, context.staff ?? [], context.saveDate);
    case 'tactics':
      return buildTacticsRows(context.tactics);
    case 'shortlist':
      return buildShortlistCsvRows(context.shortlist?.items ?? []);
    case 'season_recap':
      return buildSeasonRecapRows(context.seasonRecap);
    case 'save_chronicle':
      return buildSaveChronicleRows(context.chronicleChapters ?? []);
    default:
      return [['Report']];
  }
}

export function buildReportCsv(kind: ReportKind, context: ReportContext): string {
  return withBom(toCsv(buildReportRows(kind, context)));
}

export interface ShortlistCsvRowInput {
  name: string;
  position: string;
  age: number | null;
  nationality: string;
  currentClub: string;
  tierLabel: string;
  bestIpRole: string;
  ipRoleFitPct: number | null;
  personality: string;
  feeLabel: string;
  expectedWagePw: number | null;
  contractLabel: string;
  headline: string;
}

/**
 * Builds visible-stat-only shortlist CSV rows.
 * Never includes raw CA, raw PA, or hidden attributes.
 */
export function buildShortlistCsvRows(
  items: ReadonlyArray<ShortlistCsvRowInput>,
): Array<Array<string | number>> {
  const header = [
    'Name',
    'Position',
    'Age',
    'Nation',
    'Club',
    'Verdict',
    'Best IP Role',
    'Role Fit %',
    'Personality',
    'Deal / Fee',
    'Wage/wk',
    'Contract',
    'Headline',
  ];
  const rows = items.map((item) => [
    item.name,
    item.position,
    num(item.age),
    item.nationality,
    item.currentClub,
    item.tierLabel,
    item.bestIpRole,
    item.ipRoleFitPct !== null && Number.isFinite(item.ipRoleFitPct)
      ? `${Math.round(item.ipRoleFitPct)}%`
      : MISSING,
    item.personality,
    item.feeLabel,
    wageCell(item.expectedWagePw),
    item.contractLabel,
    item.headline,
  ]);
  return [header, ...rows] as Array<Array<string | number>>;
}

export function buildShortlistCsv(items: ReadonlyArray<ShortlistCsvRowInput>): string {
  return withBom(toCsv(buildShortlistCsvRows(items)));
}

export function buildFilteredSquadCsv(
  players: ReadonlyArray<PlayerRecord>,
  saveDate?: string,
): string {
  return withBom(toCsv(buildSquadRows(players, saveDate)));
}

export function buildSluggedCsvFileName(prefix: string, label?: string): string {
  const cleanPrefix = prefix.replace(/[^\w-]+/g, '-').replace(/^-|-$/g, '') || 'fm27-export';
  const cleanLabel = (label ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return cleanLabel ? `${cleanPrefix}-${cleanLabel}.csv` : `${cleanPrefix}.csv`;
}

function reportFileStem(context: ReportContext): string {
  const club = context.clubName.replace(/[^\w]+/g, '-').replace(/^-|-$/g, '') || 'fm27';
  const date = context.saveDate.replace(/[^\w]+/g, '-').replace(/^-|-$/g, '') || 'save';
  const modeTags = [
    context.isDemoMode ? 'demo' : null,
    context.isFastSync ? 'fast-sync' : null,
  ].filter(Boolean);
  const prefix = modeTags.length > 0 ? `fm27-${modeTags.join('-')}` : 'fm27';
  return `${prefix}-${club}-${date}`;
}

export function buildReportFileName(
  kind: ReportKind,
  context: ReportContext,
  extension: string,
): string {
  return `${reportFileStem(context)}-${kind}.${extension}`;
}

export interface ReportCardModel {
  title: string;
  clubName: string;
  saveDate: string;
  generatedLabel: string;
  headline: Array<{ label: string; value: string }>;
  topPlayers: Array<{ name: string; position: string; rating: string }>;
  tacticSlots?: Array<{
    slot: string;
    player: string;
    ipRole: string;
    oopRole: string;
    fit: string;
  }>;
  isDemoMode?: boolean;
  isFastSync?: boolean;
  footer: string;
}

export function buildReportCardModel(context: ReportContext, kind?: ReportKind): ReportCardModel {
  const finances = context.finances ?? null;
  const staff = context.staff ?? [];
  const matches = context.matches ?? [];
  const expiringPlayers12m = countExpiringPlayerContracts(
    context.players,
    context.saveDate,
    12,
  ).allClubCount;
  const expiringPlayers6m = countExpiringPlayerContracts(
    context.players,
    context.saveDate,
    6,
  ).allClubCount;
  const currencySymbol =
    context.currencySymbol ??
    resolveCurrencySymbol(finances?.cash.balanceLabel, finances?.payroll.staffPayrollLabel) ??
    DEFAULT_CURRENCY_SYMBOL;
  const wageBill = finances?.payroll.wagePayrollWeekly ?? null;
  const wageBillLabel =
    wageBill === null ? '--' : `${formatClubMoney(wageBill, currencySymbol)}/wk`;
  const wageBudgetLabel =
    finances?.payroll.wageBudgetWeekly === null || finances?.payroll.wageBudgetWeekly === undefined
      ? '--'
      : `${formatClubMoney(finances.payroll.wageBudgetWeekly, currencySymbol)}/wk`;

  let headline: Array<{ label: string; value: string }>;
  if (kind === 'staff') {
    const depts = new Set(staff.map((s) => classifyStaffDepartment(s)).filter(Boolean)).size;
    headline = [
      { label: 'Staff', value: String(staff.length) },
      { label: 'Departments', value: String(depts) },
      { label: 'Staff payroll', value: finances?.payroll.staffPayrollLabel ?? '--' },
      { label: 'Wage bill', value: wageBillLabel },
      { label: 'Balance', value: finances?.cash.balanceLabel ?? '--' },
      { label: 'Monthly net', value: finances?.cash.monthlyNetLabel ?? '--' },
      { label: 'Runway', value: finances?.cash.runwayLabel ?? '--' },
      { label: 'Squad', value: String(context.players.length) },
    ];
  } else if (kind === 'matches') {
    const isPendingFastSyncMatches = Boolean(context.isFastSync) && matches.length === 0;
    if (isPendingFastSyncMatches) {
      headline = [
        { label: 'Matches', value: 'Pending Full Sync' },
        { label: 'Record (W-D-L)', value: 'Pending Full Sync' },
        { label: 'Total xG for', value: '--' },
        { label: 'Total xG against', value: '--' },
        { label: 'Shots for', value: '--' },
        { label: 'Shots against', value: '--' },
        { label: 'Squad', value: String(context.players.length) },
        { label: 'Balance', value: finances?.cash.balanceLabel ?? '--' },
      ];
    } else {
      const wins = matches.filter((m) => m.result === 'W').length;
      const draws = matches.filter((m) => m.result === 'D').length;
      const losses = matches.filter((m) => m.result === 'L').length;
      const xGForTotal = matches.reduce(
        (sum, m) => sum + (typeof m.xGFor === 'number' && Number.isFinite(m.xGFor) ? m.xGFor : 0),
        0,
      );
      const xGAgainstTotal = matches.reduce(
        (sum, m) =>
          sum + (typeof m.xGAgainst === 'number' && Number.isFinite(m.xGAgainst) ? m.xGAgainst : 0),
        0,
      );
      const shotsFor = matches.reduce(
        (sum, m) =>
          sum + (typeof m.shotsFor === 'number' && Number.isFinite(m.shotsFor) ? m.shotsFor : 0),
        0,
      );
      const shotsAgainst = matches.reduce(
        (sum, m) =>
          sum +
          (typeof m.shotsAgainst === 'number' && Number.isFinite(m.shotsAgainst)
            ? m.shotsAgainst
            : 0),
        0,
      );
      headline = [
        { label: 'Matches', value: String(matches.length) },
        { label: 'Record (W-D-L)', value: `${wins}-${draws}-${losses}` },
        { label: 'Total xG for', value: matches.length ? xGForTotal.toFixed(1) : '--' },
        { label: 'Total xG against', value: matches.length ? xGAgainstTotal.toFixed(1) : '--' },
        { label: 'Shots for', value: String(shotsFor) },
        { label: 'Shots against', value: String(shotsAgainst) },
        { label: 'Squad', value: String(context.players.length) },
        { label: 'Balance', value: finances?.cash.balanceLabel ?? '--' },
      ];
    }
  } else if (kind === 'finances') {
    headline = [
      { label: 'Balance', value: finances?.cash.balanceLabel ?? '--' },
      { label: 'Monthly net', value: finances?.cash.monthlyNetLabel ?? '--' },
      { label: 'Runway', value: finances?.cash.runwayLabel ?? '--' },
      { label: 'Wage bill', value: wageBillLabel },
      { label: 'Wage budget', value: wageBudgetLabel },
      { label: 'Wage headroom', value: finances?.payroll.wageHeadroomLabel ?? '--' },
      { label: 'Staff payroll', value: finances?.payroll.staffPayrollLabel ?? '--' },
      { label: 'Compliance', value: finances?.payroll.wageComplianceLabel ?? '--' },
    ];
  } else if (kind === 'contracts') {
    headline = [
      { label: 'Expiring <= 12m', value: String(expiringPlayers12m) },
      { label: 'Expiring <= 6m', value: String(expiringPlayers6m) },
      { label: 'Squad', value: String(context.players.length) },
      { label: 'Staff', value: String(staff.length) },
      { label: 'Wage bill', value: wageBillLabel },
      { label: 'Wage budget', value: wageBudgetLabel },
      { label: 'Balance', value: finances?.cash.balanceLabel ?? '--' },
      { label: 'Runway', value: finances?.cash.runwayLabel ?? '--' },
    ];
  } else if (kind === 'tactics') {
    const tac = context.tactics ?? null;
    const assignedCount = tac
      ? tac.slots.filter((s) => s.playerName && s.playerName !== 'Unassigned').length
      : 0;
    headline = [
      { label: 'Formation', value: tac?.formation || '--' },
      { label: 'Preset', value: tac?.presetName || 'Home' },
      {
        label: 'Rest-Defence',
        value: tac && tac.restDefenseScore !== null ? `${tac.restDefenseScore}/100` : '--',
      },
      {
        label: 'Structure',
        value: tac?.restDefenseStructure?.replace('Rest-Defense', 'Rest Def') || '--',
      },
      { label: 'Mentality', value: tac?.mentality || 'Balanced' },
      {
        label: 'Avg XI Fit',
        value: tac && tac.avgFitPct !== null ? `${tac.avgFitPct}%` : '--',
      },
      { label: 'Assigned XI', value: `${assignedCount}/11` },
      { label: 'Squad', value: String(context.players.length) },
    ];
  } else if (kind === 'shortlist') {
    const sl = context.shortlist ?? null;
    const items = sl?.items ?? [];
    const fitScores = items
      .map((item) => item.ipRoleFitPct)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    const avgRoleFit =
      fitScores.length > 0
        ? `${Math.round(fitScores.reduce((sum, v) => sum + v, 0) / fitScores.length)}%`
        : '--';
    const ages = items
      .map((item) => item.age)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    const avgAge =
      ages.length > 0 ? (ages.reduce((sum, v) => sum + v, 0) / ages.length).toFixed(1) : '--';
    const freeAgents = items.filter((item) => /free/i.test(item.contractLabel)).length;
    const priorityCount = items.filter((item) =>
      /priority|free gem|strong/i.test(item.tierLabel),
    ).length;
    headline = [
      { label: 'Shortlist', value: sl?.name || 'Recruitment' },
      { label: 'Targets', value: String(items.length) },
      { label: 'Priority / Strong', value: String(priorityCount) },
      { label: 'Avg Role Fit', value: avgRoleFit },
      { label: 'Avg Age', value: avgAge },
      { label: 'Free Agents', value: String(freeAgents) },
      { label: 'Balance', value: finances?.cash.balanceLabel ?? '--' },
      { label: 'Squad', value: String(context.players.length) },
    ];
  } else if (kind === 'season_recap') {
    const recap = context.seasonRecap ?? null;
    const rec = recap?.record;
    headline = [
      {
        label: 'Record (W-D-L)',
        value: rec && rec.played > 0 ? `${rec.wins}-${rec.draws}-${rec.losses}` : '--',
      },
      {
        label: 'PPG',
        value: rec && rec.ppg !== null ? rec.ppg.toFixed(2) : '--',
      },
      {
        label: 'Goals',
        value: rec && rec.played > 0 ? `${rec.goalsFor}:${rec.goalsAgainst}` : '--',
      },
      {
        label: 'Clean Sheets',
        value: rec && rec.played > 0 ? String(rec.cleanSheets) : '--',
      },
      {
        label: 'Awards',
        value: String(recap?.awards.length ?? 0),
      },
      {
        label: 'Player of Season',
        value: recap?.awards.find((a) => a.id === 'pots')?.winnerName ?? '--',
      },
      {
        label: 'Golden Boot',
        value: recap?.awards.find((a) => a.id === 'top_scorer')?.winnerName ?? '--',
      },
      { label: 'Balance', value: finances?.cash.balanceLabel ?? '--' },
    ];
  } else if (kind === 'save_chronicle') {
    const chaps = context.chronicleChapters ?? [];
    const totalMilestones = chaps.reduce((sum, c) => sum + c.milestones.length, 0);
    const bestUnbeaten = chaps.reduce((max, c) => Math.max(max, c.longestUnbeatenRun), 0);
    const totalCleanSheets = chaps.reduce((sum, c) => sum + c.record.cleanSheets, 0);
    const latestChapter = chaps[chaps.length - 1] ?? null;
    headline = [
      { label: 'Chapters', value: String(chaps.length) },
      { label: 'Milestones', value: String(totalMilestones) },
      { label: 'Latest Chapter', value: latestChapter?.chapter.title || '--' },
      { label: 'Best Unbeaten', value: bestUnbeaten > 0 ? `${bestUnbeaten} matches` : '--' },
      { label: 'Clean Sheets', value: String(totalCleanSheets) },
      { label: 'Squad', value: String(context.players.length) },
      { label: 'Balance', value: finances?.cash.balanceLabel ?? '--' },
      { label: 'Save Date', value: context.saveDate || '--' },
    ];
  } else {
    headline = [
      { label: 'Squad', value: String(context.players.length) },
      { label: 'Staff', value: String(staff.length) },
      { label: 'Wage bill', value: wageBillLabel },
      { label: 'Wage budget', value: wageBudgetLabel },
      { label: 'Balance', value: finances?.cash.balanceLabel ?? '--' },
      { label: 'Monthly net', value: finances?.cash.monthlyNetLabel ?? '--' },
      { label: 'Runway', value: finances?.cash.runwayLabel ?? '--' },
      { label: 'Expiring in 12 months', value: String(expiringPlayers12m) },
    ];
  }

  const generated = context.generatedAt ?? new Date();
  const tacticSlots =
    kind === 'tactics' && context.tactics?.slots.length
      ? context.tactics.slots.slice(0, 11).map((slot) => ({
          slot: slot.label,
          player: slot.playerName || 'Unassigned',
          ipRole: slot.ipRole,
          oopRole: slot.oopRole,
          fit: slot.combinedFitPct !== null ? `${slot.combinedFitPct}%` : '--',
        }))
      : undefined;
  return {
    title: kind ? `${REPORT_LABELS[kind]} report` : 'Club report',
    clubName: context.clubName || 'FM27 save',
    saveDate: context.saveDate || 'Save date not decoded',
    generatedLabel: `Exported ${generated.toISOString().slice(0, 10)}`,
    headline,
    topPlayers: topPlayersByRating(context.players),
    ...(tacticSlots ? { tacticSlots } : {}),
    ...(context.isDemoMode ? { isDemoMode: true } : {}),
    ...(context.isFastSync ? { isFastSync: true } : {}),
    footer: context.isDemoMode
      ? 'Demo Mode sample club data (not from a personal FM27 save file).'
      : context.isFastSync
        ? 'Fast Sync partial save — match history and season stats await a Full Sync.'
        : 'Made with FM27 Command Hub. Figures come from your save file.',
  };
}

/** Truncates on word boundaries so long club names cannot run off the card. */
function fit(value: string, max: number): string {
  if (value.length <= max) return value;
  const cut = value.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.5 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

export const REPORT_CARD_WIDTH = 1080;
export const REPORT_CARD_HEIGHT = 1350;

export function buildReportCardSvg(model: ReportCardModel): string {
  const width = REPORT_CARD_WIDTH;
  const height = REPORT_CARD_HEIGHT;
  const pad = 72;
  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(
      `${model.clubName} ${model.title.toLowerCase()}`,
    )}">`,
  );
  parts.push('<rect width="100%" height="100%" fill="#0f172a"/>');
  parts.push(`<rect x="0" y="0" width="100%" height="10" fill="#10b981"/>`);
  const kickerParts = [
    'FM27 COMMAND HUB',
    model.isDemoMode ? 'DEMO SAMPLE CLUB' : null,
    model.isFastSync ? 'FAST SYNC' : null,
    model.title.toUpperCase(),
  ].filter(Boolean);
  const headerKicker = kickerParts.join(' · ');
  const subtitleParts = [
    model.saveDate,
    model.isDemoMode ? 'Demo Mode (sample club)' : null,
    model.isFastSync ? 'Fast Sync (partial save)' : null,
  ].filter(Boolean);
  const subtitleText = subtitleParts.join(' · ');
  parts.push(
    `<text x="${pad}" y="${pad + 44}" font-family="Inter, Helvetica, Arial, sans-serif" font-size="26" letter-spacing="4" fill="#94a3b8">${escapeHtml(
      headerKicker,
    )}</text>`,
  );
  parts.push(
    `<text x="${pad}" y="${pad + 116}" font-family="Inter, Helvetica, Arial, sans-serif" font-size="64" font-weight="700" fill="#f8fafc">${escapeHtml(
      fit(model.clubName, 24),
    )}</text>`,
  );
  parts.push(
    `<text x="${pad}" y="${pad + 164}" font-family="Inter, Helvetica, Arial, sans-serif" font-size="30" fill="#94a3b8">${escapeHtml(
      fit(subtitleText, 48),
    )}</text>`,
  );

  const isTacticsCard = Boolean(model.tacticSlots && model.tacticSlots.length > 0);
  const colWidth = (width - pad * 2 - 24) / 2;
  const statTop = pad + (isTacticsCard ? 200 : 220);
  const statHeight = isTacticsCard ? 96 : 132;
  const statGap = isTacticsCard ? 12 : 20;
  model.headline.forEach((stat, index) => {
    const col = index % 2;
    const row = Math.floor(index / 2);
    const x = pad + col * (colWidth + 24);
    const y = statTop + row * (statHeight + statGap);
    parts.push(
      `<rect x="${x}" y="${y}" width="${colWidth}" height="${statHeight}" rx="18" fill="#1e293b"/>`,
    );
    parts.push(
      `<text x="${x + 26}" y="${y + (isTacticsCard ? 34 : 44)}" font-family="Inter, Helvetica, Arial, sans-serif" font-size="${isTacticsCard ? 19 : 22}" letter-spacing="2" fill="#94a3b8">${escapeHtml(
        stat.label.toUpperCase(),
      )}</text>`,
    );
    parts.push(
      `<text x="${x + 26}" y="${y + (isTacticsCard ? 74 : 96)}" font-family="Inter, Helvetica, Arial, sans-serif" font-size="${isTacticsCard ? 32 : 42}" font-weight="700" fill="#f8fafc">${escapeHtml(
        fit(stat.value, 18),
      )}</text>`,
    );
  });

  const statRows = Math.ceil(model.headline.length / 2);
  const listTop = statTop + statRows * (statHeight + statGap) + 22;
  if (isTacticsCard && model.tacticSlots) {
    parts.push(
      `<text x="${pad}" y="${listTop}" font-family="Inter, Helvetica, Arial, sans-serif" font-size="22" letter-spacing="2" fill="#94a3b8">STARTING XI · IP / OOP ROLES</text>`,
    );
    const rowStep = 40;
    model.tacticSlots.slice(0, 11).forEach((slot, index) => {
      const y = listTop + 38 + index * rowStep;
      const rolePair = `${slot.ipRole} / ${slot.oopRole}`;
      parts.push(
        `<text x="${pad}" y="${y}" font-family="Inter, Helvetica, Arial, sans-serif" font-size="22" font-weight="700" fill="#34d399">${escapeHtml(
          fit(slot.slot, 6),
        )}</text>`,
      );
      parts.push(
        `<text x="${pad + 86}" y="${y}" font-family="Inter, Helvetica, Arial, sans-serif" font-size="22" font-weight="600" fill="#f8fafc">${escapeHtml(
          fit(slot.player, 18),
        )}</text>`,
      );
      parts.push(
        `<text x="${pad + 340}" y="${y}" font-family="Inter, Helvetica, Arial, sans-serif" font-size="20" fill="#94a3b8">${escapeHtml(
          fit(rolePair, 38),
        )}</text>`,
      );
      parts.push(
        `<text x="${width - pad}" y="${y}" text-anchor="end" font-family="Inter, Helvetica, Arial, sans-serif" font-size="22" font-weight="700" fill="#38bdf8">${escapeHtml(
          slot.fit,
        )}</text>`,
      );
    });
  } else {
    parts.push(
      `<text x="${pad}" y="${listTop}" font-family="Inter, Helvetica, Arial, sans-serif" font-size="24" letter-spacing="2" fill="#94a3b8">TOP RATED</text>`,
    );
    model.topPlayers.forEach((player, index) => {
      const y = listTop + 56 + index * 52;
      parts.push(
        `<text x="${pad}" y="${y}" font-family="Inter, Helvetica, Arial, sans-serif" font-size="32" fill="#e2e8f0">${escapeHtml(
          fit(player.name, 26),
        )}</text>`,
      );
      parts.push(
        `<text x="${width - pad}" y="${y}" text-anchor="end" font-family="Inter, Helvetica, Arial, sans-serif" font-size="32" font-weight="700" fill="#34d399">${escapeHtml(
          `${player.rating} · ${player.position}`,
        )}</text>`,
      );
    });
  }
  parts.push(
    `<text x="${pad}" y="${height - 56}" font-family="Inter, Helvetica, Arial, sans-serif" font-size="24" fill="#94a3b8">${escapeHtml(
      fit(`${model.generatedLabel}. ${model.footer}`, 92),
    )}</text>`,
  );
  parts.push('</svg>');
  return parts.join('');
}

export interface PrintableReport {
  title: string;
  html: string;
}

export function buildPrintableReportHtml(
  model: ReportCardModel,
  rows: ReadonlyArray<ReadonlyArray<string | number>>,
): PrintableReport {
  const [header, ...body] = rows.map((row) => row.map((value) => cell(value)));
  const head = (header ?? []).map((cellText) => `<th>${escapeHtml(cellText)}</th>`).join('');
  const trs = body
    .map((row) => `<tr>${row.map((cellText) => `<td>${escapeHtml(cellText)}</td>`).join('')}</tr>`)
    .join('');
  const stats = model.headline
    .map(
      (stat) =>
        `<div class="stat"><span class="label">${escapeHtml(stat.label)}</span><span class="value">${escapeHtml(stat.value)}</span></div>`,
    )
    .join('');
  const demoNoticeStyle = model.isDemoMode
    ? `\n  .demo-notice { display: inline-block; margin: 0 6px 12px 0; padding: 4px 8px; border-radius: 6px; border: 1px solid #d97706; background: #fef3c7; color: #92400e; font-size: 10px; font-weight: 600; }`
    : '';
  const fastSyncNoticeStyle = model.isFastSync
    ? `\n  .fast-sync-notice { display: inline-block; margin: 0 6px 12px 0; padding: 4px 8px; border-radius: 6px; border: 1px solid #d97706; background: #fef3c7; color: #92400e; font-size: 10px; font-weight: 600; }`
    : '';
  const demoNoticeHtml = model.isDemoMode
    ? `\n<div class="demo-notice">Demo Mode · Sample club data (not from a personal FM27 save file)</div>`
    : '';
  const fastSyncNoticeHtml = model.isFastSync
    ? `\n<div class="fast-sync-notice">Fast Sync · Partial save data — match records and player season stats await a Full Sync</div>`
    : '';
  return {
    title: `${model.clubName} — ${model.title}`,
    html: `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(model.clubName)} — ${escapeHtml(model.title)}</title>
<style>
  @page { size: A4 portrait; margin: 14mm; }
  * { box-sizing: border-box; }
  body { font-family: -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif; color: #0f172a; margin: 0; }
  h1 { font-size: 22px; margin: 0 0 2px; }
  .sub { color: #475569; font-size: 12px; margin-bottom: 14px; }${demoNoticeStyle}${fastSyncNoticeStyle}
  .stats { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 16px; }
  .stat { border: 1px solid #cbd5e1; border-radius: 8px; padding: 6px 10px; min-width: 128px; }
  .label { display: block; font-size: 9px; letter-spacing: .08em; text-transform: uppercase; color: #64748b; }
  .value { font-size: 14px; font-weight: 600; }
  table { border-collapse: collapse; width: 100%; font-size: 9px; }
  th, td { border-bottom: 1px solid #e2e8f0; padding: 3px 5px; text-align: left; }
  th { background: #f1f5f9; text-transform: uppercase; letter-spacing: .04em; font-size: 8px; }
  tr:nth-child(even) td { background: #f8fafc; }
  footer { margin-top: 12px; color: #64748b; font-size: 9px; }
</style>
</head>
<body>
<h1>${escapeHtml(model.clubName)}</h1>
<div class="sub">${escapeHtml(model.saveDate)} · ${escapeHtml(model.generatedLabel)}</div>${demoNoticeHtml}${fastSyncNoticeHtml}
<div class="stats">${stats}</div>
<table><thead><tr>${head}</tr></thead><tbody>${trs}</tbody></table>
<footer>${escapeHtml(model.footer)}</footer>
</body>
</html>`,
  };
}
