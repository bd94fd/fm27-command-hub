/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  Briefcase,
  Clock3,
  Command,
  Search,
  Shield,
  ShieldCheck,
  User,
  UserCheck,
  X,
} from 'lucide-react';
import { PlayerRecord, StaffRecord } from '../types/fm27';
import { VERIFIED_FM27_PATCH_LABEL } from '../data/fm27PatchVersion';
import { RecruitmentTarget } from '../types/fmSave';
import { FORMATION_PRESET_KEYS, type FormationPresetKey } from '../utils/formationPresetKeys';
import { MobileSheetFrame } from './MobileSheetFrame';
import { FilterResultsStatus } from './ui/FilterResultsStatus';
import { formatAge } from '../utils/displayValue';
import { formatDisplayDate } from '../utils/dateFormat';
import {
  buildPlayerSearchStatus,
  buildScoutTargetSearchKeywords,
  buildStaffSearchKeywords,
  preparePaletteIndex,
  rankPaletteItems,
  rankPreparedPaletteItems,
} from '../utils/paletteSearch';
import { hasPrivacyOptOutSignal, trackFeatureOpen } from '../utils/usageSignals';
import {
  captureEvent,
  type CommandPaletteCategoryValue,
  type CommandPaletteInputMethodValue,
  type ModalDismissMethodValue,
  type QueryLengthBucketValue,
} from '../utils/telemetry';
import { getNextListboxIndex } from '../utils/listboxKeyboard';
import { PRIVACY_COPY } from '../utils/privacyCopy';
import type { RecentView } from '../utils/viewPreferences';
import type { SelectTabHandler } from '../utils/navigationUrl';

export interface CommandPaletteItem {
  id: string;
  category:
    | 'Navigation'
    | 'Formation Preset'
    | 'Squad Player'
    | 'Staff'
    | 'Scout Target'
    | 'Recent'
    | 'Settings';
  title: string;
  subtitle: string;
  badge?: string;
  keywords?: readonly string[];
  hiddenWhenEmpty?: boolean;
  onSelect: () => void;
}

function getCommandPaletteQueryLengthBucket(trimmedQuery: string): QueryLengthBucketValue {
  const len = trimmedQuery.length;
  if (len === 0) return 'empty';
  if (len <= 3) return 'short';
  if (len <= 12) return 'medium';
  return 'long';
}

const COMMAND_PALETTE_CATEGORY_MAP: Record<
  CommandPaletteItem['category'],
  CommandPaletteCategoryValue
> = {
  Navigation: 'navigation',
  'Formation Preset': 'formation_preset',
  'Squad Player': 'squad_player',
  Staff: 'staff',
  'Scout Target': 'scout_target',
  Recent: 'recent',
  Settings: 'settings',
};

export interface CommandPaletteModalProps {
  isOpen: boolean;
  onClose: () => void;
  players: PlayerRecord[];
  staff: StaffRecord[];
  saveDate?: string;
  scoutTargets: RecruitmentTarget[];
  activeShape: FormationPresetKey;
  onSelectTab: SelectTabHandler;
  onOpenMatchdayCompanion?: () => void;
  onSelectPlayer: (player: PlayerRecord) => void;
  onSelectStaff: (staffMember: StaffRecord) => void;
  onOpenShortlistTarget?: (target: RecruitmentTarget) => void;
  onChangeShape: (shape: FormationPresetKey) => void;
  onOpenKnowledgeBase: () => void;
  onOpenShare?: () => void;
  onOpenSaveLibrary?: () => void;
  onOpenCalibrationLab?: (tab?: 'roles' | 'instructions' | 'diff' | 'governance') => void;
  usageSignalsEnabled: boolean;
  onToggleUsageSignals: () => void;
  developerDiagnosticsEnabled?: boolean;
  onToggleDeveloperDiagnostics?: () => void;
  /** Most recent sections, newest first. Shown when nothing is typed. */
  recentViews?: RecentView[];
  onOpenRecentView?: (href: string) => void;
}

export interface BuildCommandPaletteNavItemsParams {
  playersCount: number;
  staffCount: number;
  scoutTargetsCount: number;
  onSelectTab: SelectTabHandler;
  onOpenMatchdayCompanion?: () => void;
  onOpenKnowledgeBase: () => void;
  onOpenShare?: () => void;
  onOpenSaveLibrary?: () => void;
  developerDiagnosticsEnabled?: boolean;
  onOpenCalibrationLab?: (tab?: 'roles' | 'instructions' | 'diff' | 'governance') => void;
  onClose: () => void;
}

export function buildCommandPaletteNavItems({
  playersCount,
  staffCount,
  scoutTargetsCount,
  onSelectTab,
  onOpenMatchdayCompanion,
  onOpenKnowledgeBase,
  onOpenShare,
  onOpenSaveLibrary,
  developerDiagnosticsEnabled = false,
  onOpenCalibrationLab,
  onClose,
}: BuildCommandPaletteNavItemsParams): CommandPaletteItem[] {
  return [
    {
      id: 'nav-sync',
      category: 'Navigation',
      title: 'Hub & AI Tactical Analyst',
      subtitle: 'Import your .fm save or chat with the AI Tactical Co-Pilot',
      badge: 'Tab',
      keywords: ['action radar'],
      onSelect: () => {
        onSelectTab('sync', 'analyst');
        onClose();
      },
    },
    {
      id: 'nav-squad',
      category: 'Navigation',
      title: `Squad Analytics (${playersCount} Players)`,
      subtitle: 'Inspect player attributes, role fit scores, and season output',
      badge: 'Tab',
      onSelect: () => {
        onSelectTab('squad', 'table');
        onClose();
      },
    },
    {
      id: 'nav-tactics',
      category: 'Navigation',
      title: 'Tactical War Room & Matchday Companion',
      subtitle: 'Dual-Phase IP/OOP Best XI, Rest Defence Matrix, and Touchline Companion',
      badge: 'Tab',
      keywords: ['role weights', 'ball sim', 'phase simulator', 'last match blueprint'],
      onSelect: () => {
        onSelectTab('tactics', 'pitch');
        onClose();
      },
    },
    {
      id: 'nav-recruitment',
      category: 'Navigation',
      title:
        scoutTargetsCount > 0
          ? `Transfers, Contracts & Scout Pool (${scoutTargetsCount})`
          : 'Transfers, Contracts & Scout Pool',
      subtitle: 'Club DNA scouting, contract horizon monitor, and squad depth audit',
      badge: 'Tab',
      onSelect: () => {
        onSelectTab('recruitment', 'decisions');
        onClose();
      },
    },
    {
      id: 'nav-staff',
      category: 'Navigation',
      title: staffCount > 0 ? `Staff Directory (${staffCount})` : 'Staff Directory',
      subtitle: '8-department coaching, medical, and recruitment efficiency audit',
      badge: 'Tab',
      onSelect: () => {
        onSelectTab('staff', 'directory');
        onClose();
      },
    },
    {
      id: 'nav-league',
      category: 'Navigation',
      title: 'League Report',
      subtitle: 'Hub · Division standings, points gap, and recent league form',
      badge: 'Hub',
      keywords: [
        'league',
        'table',
        'standings',
        'division',
        'report',
        'bargain markets',
        'player leaders',
        'match evidence',
        'evidence tray',
        'standings race',
        'power rating',
        'elo',
      ],
      onSelect: () => {
        onSelectTab('sync', 'league');
        onClose();
      },
    },
    {
      id: 'nav-matchday-companion',
      category: 'Navigation',
      title: 'Matchday Companion',
      subtitle: 'Tactics · Live touchline tweaks, opposition alerts, and match prep',
      badge: 'Tactics',
      keywords: [
        'matchday',
        'companion',
        'prep',
        'touchline',
        'opposition',
        'live',
        'rematch',
        'rematch memory',
      ],
      onSelect: () => {
        if (onOpenMatchdayCompanion) {
          onOpenMatchdayCompanion();
        } else {
          onSelectTab('tactics', 'prep');
        }
        onClose();
      },
    },
    {
      id: 'nav-setpieces',
      category: 'Navigation',
      title: 'Set Pieces',
      subtitle: 'Tactics · Aerial corner routines, free kicks, and penalty takers',
      badge: 'Tactics',
      keywords: [
        'corners',
        'free kicks',
        'penalties',
        'set pieces',
        'routines',
        'rev-60',
        'variants',
      ],
      onSelect: () => {
        onSelectTab({ tab: 'tactics', panel: 'setpieces' });
        onClose();
      },
    },
    {
      id: 'nav-training',
      category: 'Navigation',
      title: 'Squad Training & Mentoring',
      subtitle: 'Squad · 7-day training planner, individual focus, and mentoring groups',
      badge: 'Squad',
      keywords: ['training', 'mentoring', 'schedule', 'intensity', 'development', 'captaincy'],
      onSelect: () => {
        onSelectTab({ tab: 'squad', panel: 'training' });
        onClose();
      },
    },
    {
      id: 'nav-matches',
      category: 'Navigation',
      title: 'Match Log Archive & 1-Click AI Debriefs',
      subtitle: 'Review fixtures, xG trends, and post-match tactical audits',
      badge: 'Tab',
      keywords: [
        'conquest',
        'conquest dex',
        'nemesis',
        'record tables',
        'saved record tables',
        'manager notes',
        'match of the season',
      ],
      onSelect: () => {
        onSelectTab('matches', 'matches');
        onClose();
      },
    },
    {
      id: 'nav-finances',
      category: 'Navigation',
      title: 'Club Finances, Wages & Runway',
      subtitle: 'Hub · Bank balance, wage cap, sponsorships, and what-if budget sandbox',
      badge: 'Hub',
      keywords: ['budget ledger', 'post-deal'],
      onSelect: () => {
        onSelectTab('sync', 'finances');
        onClose();
      },
    },
    {
      id: 'nav-journey',
      category: 'Navigation',
      title: 'Save-to-Save Journey & AI Briefing',
      subtitle: 'Hub · Compare career saves, stat risers/fallers, and season narrative',
      badge: 'Hub',
      keywords: [
        'best xi',
        'former players',
        'season recap',
        'manager report card',
        'data graphics',
        'style fingerprint',
        'squad grades',
        'loaned out',
        'player spotlight',
        'turning points',
        'save chronicle',
        'road to here',
        'match of the season',
        'decision impact',
        'before and after',
        'before & after',
      ],
      onSelect: () => {
        onSelectTab('sync', 'journey');
        onClose();
      },
    },
    {
      id: 'nav-contracts-loans',
      category: 'Navigation',
      title: 'Contracts & Loan Decisions',
      subtitle: 'Transfers · Expiring deals, renewal priorities, and loan strategy',
      badge: 'Transfers',
      keywords: [
        'contracts',
        'renewals',
        'expiring',
        'wages',
        'loans',
        'loan',
        'decisions',
        'window planner',
      ],
      onSelect: () => {
        onSelectTab({ tab: 'recruitment', panel: 'decisions' });
        onClose();
      },
    },
    {
      id: 'nav-shortlist',
      category: 'Navigation',
      title: 'Shortlist',
      subtitle: 'Transfers · Scouted targets, agent quotes, and Club DNA shortlist',
      badge: 'Transfers',
      keywords: ['shortlist', 'targets', 'scouting', 'transfers', 'signings', 'loan realism'],
      onSelect: () => {
        onSelectTab({ tab: 'recruitment', panel: 'shortlist' });
        onClose();
      },
    },
    {
      id: 'nav-squad-depth-audit',
      category: 'Navigation',
      title: 'Squad Depth Audit',
      subtitle: 'Transfers · Positional cover, 3-tier depth gaps, and succession plan',
      badge: 'Transfers',
      keywords: ['depth', 'audit', 'gaps', 'cover', 'succession', 'squad depth'],
      onSelect: () => {
        onSelectTab({ tab: 'recruitment', panel: 'audit' });
        onClose();
      },
    },
    {
      id: 'nav-relegated-raids',
      category: 'Navigation',
      title: 'Relegated Club Raids',
      subtitle: 'Transfers · Bargain targets from relegated clubs across save snapshots',
      badge: 'Transfers',
      keywords: ['raids', 'relegated', 'relegation', 'bargains', 'transfers'],
      hiddenWhenEmpty: true,
      onSelect: () => {
        onSelectTab({ tab: 'recruitment', panel: 'raids' });
        onClose();
      },
    },
    {
      id: 'nav-squad-analytics',
      category: 'Navigation',
      title: 'Squad Analytics & Charts',
      subtitle: 'Squad · Depth verdicts, scatter plots, finishing dumbbells, and pressing leaders',
      badge: 'Squad',
      keywords: [
        'analytics',
        'charts',
        'scatter',
        'depth',
        'squad',
        'wage value',
        'overpaid',
        'surplus audit',
      ],
      hiddenWhenEmpty: true,
      onSelect: () => {
        onSelectTab({ tab: 'squad', panel: 'analytics' });
        onClose();
      },
    },
    {
      id: 'nav-squad-compare',
      category: 'Navigation',
      title: 'Squad Head-to-Head Compare',
      subtitle: 'Squad · Side-by-side player comparison with role fit and attribute deltas',
      badge: 'Squad',
      keywords: ['compare', 'comparison', 'head to head', 'vs', 'squad'],
      hiddenWhenEmpty: true,
      onSelect: () => {
        onSelectTab({ tab: 'squad', panel: 'compare' });
        onClose();
      },
    },
    {
      id: 'nav-squad-progression',
      category: 'Navigation',
      title: 'Squad Progression Tracker',
      subtitle: 'Squad · Cross-save attribute, minutes, and performance progression',
      badge: 'Squad',
      keywords: [
        'progression',
        'development',
        'growth',
        'attributes',
        'squad',
        'former players',
        'stalled u23',
        'stalled',
        'u23',
        'youth intake',
      ],
      hiddenWhenEmpty: true,
      onSelect: () => {
        onSelectTab({ tab: 'squad', panel: 'progression' });
        onClose();
      },
    },
    {
      id: 'nav-squad-medical',
      category: 'Navigation',
      title: 'Squad Medical & Fitness',
      subtitle: 'Squad · Active injuries, return fixtures, suspensions, load risk, and fitness',
      badge: 'Squad',
      keywords: [
        'medical',
        'fitness',
        'injuries',
        'suspensions',
        'condition',
        'sharpness',
        'injury prone',
        'squad',
      ],
      hiddenWhenEmpty: true,
      onSelect: () => {
        onSelectTab({ tab: 'squad', panel: 'medical' });
        onClose();
      },
    },
    {
      id: 'nav-matches-trends',
      category: 'Navigation',
      title: 'Match Trends & xG Momentum',
      subtitle: 'Matches · Rolling xG trend charts, pulse ribbon, and fixture run-in',
      badge: 'Matches',
      keywords: ['trends', 'xg', 'momentum', 'form', 'matches', 'charts'],
      hiddenWhenEmpty: true,
      onSelect: () => {
        onSelectTab({ tab: 'matches', panel: 'trends' });
        onClose();
      },
    },
    {
      id: 'nav-staff-matrix',
      category: 'Navigation',
      title: 'Staff Training & Dept Matrix',
      subtitle: 'Staff · Coaching, scouting, and medical star ratings with gap action plan',
      badge: 'Staff',
      keywords: [
        'matrix',
        'staff',
        'coaching',
        'stars',
        'departments',
        'training',
        'backroom audit',
        'find upgrade',
      ],
      hiddenWhenEmpty: true,
      onSelect: () => {
        onSelectTab({ tab: 'staff', panel: 'matrix' });
        onClose();
      },
    },
    {
      id: 'nav-staff-chart',
      category: 'Navigation',
      title: 'Staff Org Chart',
      subtitle: 'Staff · Backroom hierarchy across board, coaching, recruitment, and medical',
      badge: 'Staff',
      keywords: ['org chart', 'chart', 'hierarchy', 'organisation', 'organization', 'staff'],
      hiddenWhenEmpty: true,
      onSelect: () => {
        onSelectTab({ tab: 'staff', panel: 'chart' });
        onClose();
      },
    },
    {
      id: 'nav-staff-jobs',
      category: 'Navigation',
      title: 'Staff Job Market',
      subtitle: 'Staff · Open club vacancies and backroom job openings from the save',
      badge: 'Staff',
      keywords: ['jobs', 'job market', 'vacancies', 'openings', 'staff'],
      hiddenWhenEmpty: true,
      onSelect: () => {
        onSelectTab({ tab: 'staff', panel: 'jobs' });
        onClose();
      },
    },
    {
      id: 'nav-staff-targets',
      category: 'Navigation',
      title: 'Staff Hire Targets',
      subtitle: 'Staff · Free-agent and market backroom staff candidates from Full Sync',
      badge: 'Staff',
      keywords: ['targets', 'hire targets', 'staff market', 'free agent staff', 'staff'],
      hiddenWhenEmpty: true,
      onSelect: () => {
        onSelectTab({ tab: 'staff', panel: 'targets' });
        onClose();
      },
    },
    ...(developerDiagnosticsEnabled
      ? [
          {
            id: 'nav-data-save',
            category: 'Navigation' as const,
            title: 'Data & Save',
            subtitle: 'Hub · Save verification, extraction coverage, and compatibility checks',
            badge: 'Hub',
            keywords: ['data', 'save', 'quality', 'diagnostics', 'verification', 'compatibility'],
            onSelect: () => {
              onSelectTab('sync', 'quality');
              onClose();
            },
          },
        ]
      : []),
    {
      id: 'nav-kb',
      category: 'Navigation',
      title: `FM27 ${VERIFIED_FM27_PATCH_LABEL} Verified Knowledge Base`,
      subtitle: 'Open Dual-Phase IP/OOP role definitions and playbook laws',
      badge: 'Modal',
      onSelect: () => {
        onOpenKnowledgeBase();
        onClose();
      },
    },
    ...(onOpenShare
      ? [
          {
            id: 'nav-share-report',
            category: 'Navigation' as const,
            title: 'Share & Export Report',
            subtitle: 'Export CSV, SVG, printable reports, or create a read-only share link',
            badge: 'Modal',
            keywords: ['share', 'export', 'report', 'csv', 'link', 'summary'],
            onSelect: () => {
              onOpenShare();
              onClose();
            },
          },
        ]
      : []),
    ...(onOpenSaveLibrary
      ? [
          {
            id: 'nav-save-library',
            category: 'Navigation' as const,
            title: 'Save Library',
            subtitle: 'Switch between cached .fm saves, remove old saves, or import a new save',
            badge: 'Drawer',
            keywords: ['save library', 'saves', 'switch save', 'cached saves', 'library'],
            onSelect: () => {
              onOpenSaveLibrary();
              onClose();
            },
          },
        ]
      : []),
    ...(developerDiagnosticsEnabled && onOpenCalibrationLab
      ? [
          {
            id: 'nav-calibration-lab',
            category: 'Navigation' as const,
            title: 'Binary Calibration Lab',
            subtitle: 'Developer · Inspect binary role dictionaries, instructions, and save diffs',
            badge: 'Modal',
            keywords: [
              'calibration',
              'binary',
              'diagnostics',
              'verification',
              'compatibility',
              'data',
              'save',
              'quality',
            ],
            onSelect: () => {
              onOpenCalibrationLab('roles');
              onClose();
            },
          },
        ]
      : []),
  ];
}

const EMPTY_RECENT_VIEWS: RecentView[] = [];
/**
 * Only defer query ranking when the palette holds a large save corpus.
 * For small/typical saves, synchronous ranking over the pre-indexed list runs
 * in <0.1 ms and avoids a stale-listbox intermediate render frame.
 */
const DEFERRED_PALETTE_ITEM_THRESHOLD = 400;

const CommandPaletteModalInner: React.FC<CommandPaletteModalProps> = ({
  isOpen,
  onClose,
  players,
  staff,
  saveDate,
  scoutTargets,
  activeShape,
  onSelectTab,
  onOpenMatchdayCompanion,
  onSelectPlayer,
  onSelectStaff,
  onOpenShortlistTarget,
  onChangeShape,
  onOpenKnowledgeBase,
  onOpenShare,
  onOpenSaveLibrary,
  onOpenCalibrationLab,
  usageSignalsEnabled,
  onToggleUsageSignals,
  developerDiagnosticsEnabled = false,
  onToggleDeveloperDiagnostics,
  recentViews = EMPTY_RECENT_VIEWS,
  onOpenRecentView,
}) => {
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const trackedOpenRef = useRef(false);
  const didSelectRef = useRef(false);
  const dismissedRef = useRef(false);
  const hadZeroResultsRef = useRef(false);
  const lastZeroResultKeyRef = useRef<string | null>(null);

  // The palette is mounted only while open, so this counts every opening path,
  // including the Cmd/Ctrl+K shortcut that bypasses the parent handler.
  useEffect(() => {
    if (!isOpen) {
      trackedOpenRef.current = false;
      didSelectRef.current = false;
      dismissedRef.current = false;
      hadZeroResultsRef.current = false;
      lastZeroResultKeyRef.current = null;
      return;
    }
    if (!trackedOpenRef.current) {
      trackedOpenRef.current = true;
      didSelectRef.current = false;
      dismissedRef.current = false;
      hadZeroResultsRef.current = false;
      lastZeroResultKeyRef.current = null;
      trackFeatureOpen('command_palette_open');
    }
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setActiveIndex(0);
      window.setTimeout(() => {
        inputRef.current?.focus();
      }, 20);
    }
  }, [isOpen]);

  const allItems = useMemo<CommandPaletteItem[]>(() => {
    const items: CommandPaletteItem[] = [
      ...buildCommandPaletteNavItems({
        playersCount: players.length,
        staffCount: staff.length,
        scoutTargetsCount: scoutTargets.length,
        onSelectTab,
        onOpenMatchdayCompanion,
        onOpenKnowledgeBase,
        onOpenShare,
        onOpenSaveLibrary,
        developerDiagnosticsEnabled,
        onOpenCalibrationLab,
        onClose,
      }),
      {
        id: 'settings-usage-signals',
        category: 'Settings',
        title: hasPrivacyOptOutSignal()
          ? 'Usage signals: Paused (DNT/GPC)'
          : usageSignalsEnabled
            ? 'Usage signals: On'
            : 'Usage signals: Off',
        subtitle: hasPrivacyOptOutSignal()
          ? PRIVACY_COPY.commandPaletteBrowserOptOutSubtitle
          : usageSignalsEnabled
            ? PRIVACY_COPY.commandPaletteOnSubtitle
            : PRIVACY_COPY.commandPaletteOffSubtitle,
        badge: 'Privacy',
        onSelect: () => {
          if (!hasPrivacyOptOutSignal()) {
            onToggleUsageSignals();
          }
          onClose();
        },
      },
      ...(onToggleDeveloperDiagnostics
        ? [
            {
              id: 'settings-developer-diagnostics',
              category: 'Settings' as const,
              title: developerDiagnosticsEnabled
                ? 'Developer diagnostics: On'
                : 'Developer diagnostics: Off',
              subtitle: developerDiagnosticsEnabled
                ? 'Save verification, coverage, and calibration lab are shown. Select to turn off.'
                : 'Show save verification, coverage, and binary calibration lab.',
              badge: 'Developer',
              keywords: ['dev', 'debug', 'diagnostics', 'calibration', 'quality', 'proof'],
              hiddenWhenEmpty: !developerDiagnosticsEnabled,
              onSelect: () => {
                onToggleDeveloperDiagnostics();
                onClose();
              },
            },
          ]
        : []),
    ];

    FORMATION_PRESET_KEYS.forEach((shape) => {
      items.push({
        id: `shape-${shape}`,
        category: 'Formation Preset',
        title: `Switch Formation to ${shape}`,
        subtitle:
          shape === activeShape
            ? 'Currently active formation preset in Tactical War Room'
            : 'Apply formation preset and jump to Tactical War Room',
        badge: shape === activeShape ? 'Active' : 'Preset',
        onSelect: () => {
          onChangeShape(shape);
          onSelectTab({ tab: 'tactics', panel: 'pitch' });
          onClose();
        },
      });
    });

    players.forEach((p) => {
      const { keywords, statusLabels } = buildPlayerSearchStatus(p, saveDate);
      const statusSuffix = statusLabels.length > 0 ? ` · ${statusLabels.join(' · ')}` : '';
      items.push({
        id: `player-${p.id}`,
        category: 'Squad Player',
        title: p.name,
        subtitle: `${p.position} · Age ${formatAge(p.age)} · IP: ${p.ipRole} / OOP: ${p.oopRole}${statusSuffix}`,
        badge: statusLabels[0] ?? `${p.ability.toFixed(1)}★`,
        keywords,
        onSelect: () => {
          onSelectPlayer(p);
          onClose();
        },
      });
    });

    staff.forEach((s) => {
      const keywords = buildStaffSearchKeywords(s, saveDate);
      items.push({
        id: `staff-${s.id}`,
        category: 'Staff',
        title: s.name,
        subtitle: `${s.role} · ${s.club} · Age ${formatAge(s.age)}`,
        badge: s.nation,
        keywords,
        onSelect: () => {
          onSelectStaff(s);
          onClose();
        },
      });
    });

    scoutTargets.forEach((t, idx) => {
      const keywords = buildScoutTargetSearchKeywords(t);
      const formattedExpiry = formatDisplayDate(t.expires);
      const expiryLabel = formattedExpiry === '--' ? '≤6m' : formattedExpiry;
      items.push({
        id: `target-${t.uid || idx}-${t.name}`,
        category: 'Scout Target',
        title: t.name,
        subtitle: `${t.primaryPosition} · Age ${formatAge(t.age)} · ${t.nationality} · ${
          t.isFreeAgent ? 'Free Agent' : `Expires ${expiryLabel}`
        }`,
        badge: t.isFreeAgent ? 'Free' : 'Scouted',
        keywords,
        onSelect: () => {
          if (onOpenShortlistTarget) {
            onOpenShortlistTarget(t);
          } else {
            onSelectTab({ tab: 'recruitment', panel: 'shortlist' });
          }
          onClose();
        },
      });
    });

    return items;
  }, [
    players,
    staff,
    saveDate,
    scoutTargets,
    activeShape,
    onSelectTab,
    onOpenMatchdayCompanion,
    onSelectPlayer,
    onSelectStaff,
    onOpenShortlistTarget,
    onChangeShape,
    onOpenKnowledgeBase,
    onOpenShare,
    onOpenSaveLibrary,
    onOpenCalibrationLab,
    usageSignalsEnabled,
    onToggleUsageSignals,
    developerDiagnosticsEnabled,
    onToggleDeveloperDiagnostics,
    onClose,
  ]);

  const recentItems = useMemo<CommandPaletteItem[]>(
    () =>
      recentViews.slice(0, 4).map((view) => ({
        id: `recent-${view.href}`,
        category: 'Recent',
        title: view.label,
        subtitle: 'Pick up where you left off',
        onSelect: () => {
          onOpenRecentView?.(view.href);
          onClose();
        },
      })),
    [recentViews, onOpenRecentView, onClose],
  );

  const searchableItems = useMemo(() => [...recentItems, ...allItems], [recentItems, allItems]);
  const preparedAllItems = useMemo(() => preparePaletteIndex(allItems), [allItems]);
  const effectiveQuery = allItems.length >= DEFERRED_PALETTE_ITEM_THRESHOLD ? deferredQuery : query;
  const isSearchPending = effectiveQuery !== query;

  const filteredItems = useMemo(
    () =>
      effectiveQuery.trim()
        ? // Typing is a search: recent shortcuts would only crowd the real hits.
          rankPreparedPaletteItems(preparedAllItems, effectiveQuery, {
            totalLimit: 35,
            perCategoryLimit: 8,
          })
        : rankPaletteItems(searchableItems, '', { emptyLimit: 28 }),
    [searchableItems, preparedAllItems, effectiveQuery],
  );

  useEffect(() => {
    setActiveIndex(0);
  }, [filteredItems]);

  const trimmedEffectiveQuery = effectiveQuery.trim();
  const hasLoadedSave = players.length > 0 || staff.length > 0 || scoutTargets.length > 0;

  useEffect(() => {
    if (!isOpen || !trimmedEffectiveQuery || filteredItems.length > 0) {
      lastZeroResultKeyRef.current = null;
      return;
    }
    hadZeroResultsRef.current = true;
    const zeroResultKey = `${trimmedEffectiveQuery.toLowerCase()}|${hasLoadedSave ? '1' : '0'}`;
    if (lastZeroResultKeyRef.current === zeroResultKey) return;
    lastZeroResultKeyRef.current = zeroResultKey;
    if (!hasPrivacyOptOutSignal()) {
      captureEvent('command_palette_zero_results', {
        query_length_bucket: getCommandPaletteQueryLengthBucket(trimmedEffectiveQuery),
        has_loaded_save: hasLoadedSave,
      });
    }
  }, [isOpen, trimmedEffectiveQuery, filteredItems.length, hasLoadedSave]);

  if (!isOpen) return null;

  const safeActiveIndex =
    filteredItems.length > 0 ? Math.min(activeIndex, filteredItems.length - 1) : 0;

  const getOptionId = (id: string) =>
    `command-palette-option-${id.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
  const activeOptionId = filteredItems[safeActiveIndex]
    ? getOptionId(filteredItems[safeActiveIndex].id)
    : undefined;

  const handleSelectItem = (
    item: CommandPaletteItem,
    resultIndex: number,
    inputMethod: CommandPaletteInputMethodValue,
    usedSearch = effectiveQuery.trim().length > 0,
  ) => {
    didSelectRef.current = true;
    const isDisablingUsageSignals =
      item.id === 'settings-usage-signals' && usageSignalsEnabled && !hasPrivacyOptOutSignal();
    const isConquestDexJump = item.id === 'nav-matches' && /\b(?:conquest|nemesis)\b/i.test(query);
    if (!isDisablingUsageSignals && !hasPrivacyOptOutSignal()) {
      captureEvent('command_palette_item_selected', {
        category: COMMAND_PALETTE_CATEGORY_MAP[item.category],
        input_method: inputMethod,
        used_search: usedSearch,
        result_index: resultIndex,
        ...(isConquestDexJump ? { destination_override: 'conquest_dex' as const } : {}),
      });
    }
    if (isConquestDexJump) {
      onSelectTab({ tab: 'matches', panel: 'matches', focus: 'conquest-dex' });
      onClose();
      return;
    }
    item.onSelect();
  };

  const handleDismiss = (method: ModalDismissMethodValue) => {
    if (didSelectRef.current || dismissedRef.current || hasPrivacyOptOutSignal()) return;
    dismissedRef.current = true;
    const trimmedQuery = query.trim();
    captureEvent('command_palette_dismissed', {
      dismiss_method: method,
      used_search: trimmedQuery.length > 0,
      query_length_bucket: getCommandPaletteQueryLengthBucket(trimmedQuery),
      had_zero_results: hadZeroResultsRef.current,
    });
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const nextIndex = getNextListboxIndex(safeActiveIndex, filteredItems.length, e.key, {
      includeHomeEnd: false,
    });
    if (nextIndex !== null) {
      e.preventDefault();
      setActiveIndex(nextIndex);
      return;
    }
    if (e.key === 'Enter' && !e.nativeEvent?.isComposing) {
      const liveItems = isSearchPending
        ? query.trim()
          ? rankPreparedPaletteItems(preparedAllItems, query, {
              totalLimit: 35,
              perCategoryLimit: 8,
            })
          : rankPaletteItems(searchableItems, '', { emptyLimit: 28 })
        : filteredItems;
      const targetIndex = isSearchPending ? 0 : safeActiveIndex;
      const targetItem = liveItems[targetIndex];
      if (targetItem) {
        e.preventDefault();
        handleSelectItem(targetItem, targetIndex, 'keyboard', query.trim().length > 0);
      }
    }
  };

  const renderCategoryIcon = (cat: CommandPaletteItem['category']) => {
    switch (cat) {
      case 'Navigation':
        return <Command className="h-4 w-4 text-emerald-400 shrink-0" />;
      case 'Formation Preset':
        return <Shield className="h-4 w-4 text-sky-400 shrink-0" />;
      case 'Squad Player':
        return <User className="h-4 w-4 text-amber-300 shrink-0" />;
      case 'Staff':
        return <UserCheck className="h-4 w-4 text-sky-300 shrink-0" />;
      case 'Scout Target':
        return <Briefcase className="h-4 w-4 text-emerald-300 shrink-0" />;
      case 'Recent':
        return <Clock3 className="h-4 w-4 text-slate-300 shrink-0" />;
      case 'Settings':
        return <ShieldCheck className="h-4 w-4 text-emerald-300 shrink-0" />;
    }
  };

  const paletteStatusMessage =
    filteredItems.length === 0
      ? `No matching players, staff, formations, or tabs for "${effectiveQuery}".`
      : `${filteredItems.length} ${filteredItems.length === 1 ? 'result' : 'results'} shown.`;
  const paletteStatusKey = `${trimmedEffectiveQuery}|${filteredItems.length}`;

  return (
    <MobileSheetFrame
      isOpen={isOpen}
      onClose={onClose}
      onDismiss={handleDismiss}
      ariaLabel="Quick-Jump Command Palette"
      maxWidthClass="sm:max-w-2xl"
      alignTopDesktop
      bodyClassName="p-2"
      customHeader={
        <div className="flex items-center gap-3 px-4 py-3">
          <Search className="h-4 w-4 text-emerald-400 shrink-0" />
          <input
            ref={inputRef}
            id="command-palette-search"
            name="commandPaletteSearch"
            type="text"
            role="combobox"
            aria-label="Search players, staff, tabs, or status"
            aria-expanded={filteredItems.length > 0}
            aria-controls={filteredItems.length > 0 ? 'command-palette-listbox' : undefined}
            aria-autocomplete="list"
            aria-activedescendant={activeOptionId}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder="Search player, staff, tab, or status (trial, expiring, free…)"
            className="w-full min-h-[44px] desktop-shell:min-h-[38px] bg-transparent text-base sm:text-sm text-white placeholder:text-slate-400 focus:outline-none"
          />
          <button
            type="button"
            onClick={() => {
              handleDismiss('close_button');
              onClose();
            }}
            aria-label="Close Command Palette"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 hover:text-white transition cursor-pointer shrink-0"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      }
      footerClassName="hidden sm:block short-viewport:hidden"
      footer={
        <div className="flex items-center justify-between type-meta text-slate-400">
          <div className="flex items-center gap-3">
            <span>
              <kbd className="rounded-md bg-slate-800 px-1.5 py-0.5 font-mono type-meta text-slate-200">
                ↑↓
              </kbd>{' '}
              Navigate
            </span>
            <span>
              <kbd className="rounded-md bg-slate-800 px-1.5 py-0.5 font-mono type-meta text-slate-200">
                ↵
              </kbd>{' '}
              Select
            </span>
            <span>
              <kbd className="rounded-md bg-slate-800 px-1.5 py-0.5 font-mono type-meta text-slate-200">
                Esc
              </kbd>{' '}
              Close
            </span>
          </div>
          <span className="font-mono type-meta text-emerald-400">Shortcut: ⌘K / Ctrl+K</span>
        </div>
      }
    >
      <FilterResultsStatus
        message={paletteStatusMessage}
        changeKey={paletteStatusKey}
        testId="command-palette-results-status"
      />
      {/* Results List */}
      {filteredItems.length === 0 ? (
        <div className="py-10 text-center text-xs text-slate-400">
          No matching players, staff, formations, or tabs for &ldquo;{effectiveQuery}&rdquo;.
        </div>
      ) : (
        <div
          id="command-palette-listbox"
          role="listbox"
          aria-label="Command palette results"
          aria-busy={isSearchPending || undefined}
          className="max-h-[62dvh] sm:max-h-[60dvh] space-y-1"
        >
          {filteredItems.map((item, idx) => {
            const isSelected = idx === safeActiveIndex;
            return (
              <button
                key={item.id}
                id={getOptionId(item.id)}
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={isSelected}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => handleSelectItem(item, idx, 'pointer')}
                className={`w-full min-w-0 min-h-[44px] flex flex-wrap sm:flex-nowrap items-start justify-between gap-3 rounded-xl px-3 py-2 text-left transition cursor-pointer ${
                  isSelected
                    ? 'bg-emerald-500/20 border border-emerald-500/40 text-white'
                    : 'border border-transparent hover:bg-slate-800/70 text-slate-200'
                }`}
              >
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  <span className="mt-0.5 shrink-0">{renderCategoryIcon(item.category)}</span>
                  <div className="min-w-0 flex-1 break-words">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span
                        className="text-xs sm:text-sm font-bold truncate max-w-full"
                        title={item.title}
                      >
                        {item.title}
                      </span>
                      <span className="type-label font-mono text-slate-400 min-w-0 max-w-full break-words">
                        {item.category}
                      </span>
                    </div>
                    <div className="type-meta text-slate-400 line-clamp-2" title={item.subtitle}>
                      {item.subtitle}
                    </div>
                  </div>
                </div>
                {item.badge && (
                  <span className="shrink-0 max-w-full break-words rounded-md surface-recessed border border-slate-700 px-2 py-0.5 font-mono type-meta font-semibold text-emerald-300">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </MobileSheetFrame>
  );
};

export const CommandPaletteModal = React.memo(CommandPaletteModalInner);
