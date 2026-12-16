/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Personal Custom Playbook & Templates store + AI Analyst formatter (R140).
 * User-intent storage (`fm27_personal_playbook_v1`) kept separate from decoded
 * save state so switching or editing a Playbook immediately updates both the
 * Knowledge Base Playbook view and live AI Analyst prompt context.
 * Strictly zero raw CA/PA.
 */

import { PLAYBOOK_V2_REFERENCE_RULES } from '../data/matchAndTacticsData';
import { resolveBrowserStorage } from './browserStorage';

export const PERSONAL_PLAYBOOK_STORAGE_KEY = 'fm27_personal_playbook_v1';
export const DEFAULT_PLAYBOOK_ID = 'bobby-playbook-v2';

export interface PersonalPlaybookRule {
  id: string;
  section?: string;
  tag: string;
  title: string;
  summary: string;
  inGameSetting?: string;
}

export interface PersonalPlaybook {
  id: string;
  name: string;
  subtitle: string;
  source: 'template' | 'custom';
  preferredShape: string;
  playingStyle: string;
  clubAims: string;
  recruitmentPhilosophy: string;
  nonNegotiables: string[];
  rules: PersonalPlaybookRule[];
  updatedAt: string;
}

export interface PersonalPlaybookStore {
  activePlaybookId: string;
  customPlaybooks: PersonalPlaybook[];
}

export const BUILT_IN_PLAYBOOK_TEMPLATES: readonly PersonalPlaybook[] = [
  {
    id: 'bobby-playbook-v2',
    name: "Bobby Dean's Playbook v2.0",
    subtitle:
      'Dual-Phase 4-3-3 architecture, Tracking Wingers OOP, 3-man Rest-Defence box, 2-window subs & disciplined wage control.',
    source: 'template',
    preferredShape: '4-3-3 DM Wide',
    playingStyle:
      'Balanced ground build-up in possession with Tracking Wingers (TW) out of possession and a 3-man Rest-Defence base behind the ball.',
    clubAims:
      'Overperform wage budget through tactical discipline, zero debt drift, and a clear senior-to-U23 succession pipeline.',
    recruitmentPhilosophy:
      'Prioritise free agents, loans, and undervalued U23 upgrades that fit dual-phase roles and stay strictly inside the club wage cap.',
    nonNegotiables: [
      'Both wide forwards use Tracking Winger (TW) OOP to stop 2v1 flank overloads',
      'Always keep a 3-man Rest-Defence base (2 CBs + 1 holding DM or tucked FB)',
      'Batch subs into 62m and 75m windows — never substitute both starting CBs together',
      'Never pull the holding DM for a 4-2-4 when chasing late; change one tactical variable at a time',
    ],
    rules: PLAYBOOK_V2_REFERENCE_RULES.map((r) => ({
      id: r.id,
      section: r.section,
      tag: r.tag,
      title: r.title,
      summary: r.summary,
      inGameSetting: r.inGameSetting,
    })),
    updatedAt: '2026-12-01',
  },
  {
    id: 'high-press-youth',
    name: 'High-Press Youth Developer',
    subtitle:
      'Front-foot counter-pressing template built around athletic U23 recruitment, aggressive turnovers, and player trading.',
    source: 'template',
    preferredShape: '4-2-3-1 DM AM Wide',
    playingStyle:
      'High defensive line, aggressive counter-press immediately after losing possession, and rapid vertical attacks into space.',
    clubAims:
      'Develop U21/U23 talent for first-team minutes, sell at peak value, and reinvest profits into higher-ceiling replacements.',
    recruitmentPhilosophy:
      'Target high Stamina, Work Rate, Pace, and Determination players aged 17–23 with strong resale upside.',
    nonNegotiables: [
      'Rotate heavily in double gameweeks to protect high-press stamina and prevent soft-tissue injuries',
      'Promote at least 2 U21 prospects into the matchday squad each season',
      'Sell peak-age squad players when a younger replacement is ready and fee covers reinvestment',
    ],
    rules: [
      {
        id: 'hp-press-trap',
        section: 'Pressing & Transitions',
        tag: 'COUNTER-PRESS',
        title: 'Trigger Press High with Athletic Front Four',
        summary:
          'Pin opposition build-up early using a Tracking Centre Forward and energetic attacking midfielders with Work Rate and Stamina >= 13.',
        inGameSetting:
          'Out of Possession -> Higher Line + Trigger Press More Often + Prevent Short GK Distribution.',
      },
      {
        id: 'hp-youth-pathway',
        section: 'Squad Building',
        tag: 'YOUTH PATHWAY',
        title: 'Protect U23 Minutes & Active Mentoring Triads',
        summary:
          'Give top U21 prospects regular cup starts and 20-minute league cameos while pairing them with Professional or Resolute mentors.',
        inGameSetting:
          'Training -> Mentoring Groups: 1 senior leader + 2 high-upside youths in the same tactical unit.',
      },
    ],
    updatedAt: '2026-12-01',
  },
  {
    id: 'pragmatic-counter',
    name: 'Pragmatic Low-Block Counter',
    subtitle:
      'Underdog survival and promotion blueprint built on compact defending, fast counters, and set-piece margins.',
    source: 'template',
    preferredShape: '4-4-2',
    playingStyle:
      'Compact mid-to-low defensive block denying central space, releasing quick direct balls into channels on turnovers.',
    clubAims:
      'Stay hard to beat against richer clubs, grind out away points, and maximise set-piece xG.',
    recruitmentPhilosophy:
      'Prioritise aerial dominance at CB/ST, blistering pace on the break, low-cost loans, and proven leaders.',
    nonNegotiables: [
      'Never commit both full-backs forward simultaneously against stronger opposition',
      'Prioritise Jumping Reach, Positioning, and Pace over luxury technical flair',
      'Dedicate weekly training slots to attacking and defending set pieces',
    ],
    rules: [
      {
        id: 'pc-compact-block',
        section: 'Defensive Structure',
        tag: 'MID/LOW BLOCK',
        title: 'Protect Central Zones & Force Opposition Wide',
        summary:
          'Keep two compact banks of four with narrow defensive spacing so opponents are forced into low-percentage wide crosses.',
        inGameSetting: 'Out of Possession -> Mid/Low Block + Drop Off More + Trap Outside.',
      },
      {
        id: 'pc-direct-counter',
        section: 'Transitions',
        tag: 'DIRECT BREAK',
        title: 'Exploit Space Behind High Lines Immediately',
        summary:
          'Distribute quickly to fast wide outlets or a physical Target Forward as soon as possession is won.',
        inGameSetting:
          'In Transition -> Counter + Quick GK Distribution to Flanks / Target Forward.',
      },
    ],
    updatedAt: '2026-12-01',
  },
  {
    id: 'possession-control',
    name: 'Positional Possession Control',
    subtitle:
      'Patient ball-dominant blueprint built on 3-2 rest-defence build-up, technical midfielders, and high xG control.',
    source: 'template',
    preferredShape: '4-3-3 DM Wide',
    playingStyle:
      'Short patient build-up from the goalkeeper forming a 3-2 base, pinning opponents deep and creating high-value cutbacks.',
    clubAims:
      'Dominate possession and field tilt, concede under 0.9 xGA per match, and play cohesive technical football.',
    recruitmentPhilosophy:
      'Prioritise First Touch, Passing, Decisions, Composure, and press resistance across every outfield line.',
    nonNegotiables: [
      'Keep Passing Directness short and avoid low-percentage long shots',
      'Always provide a central pivot and Inside Full-Back or Inside Wing-Back passing triangle during build-up',
      'Use a Ball-Playing Goalkeeper for short distribution in possession paired with a Sweeper Keeper out of possession',
    ],
    rules: [
      {
        id: 'pos-32-buildup',
        section: 'Build-Up',
        tag: '3-2 BASE',
        title: 'Build in a 3-2 Structure to Beat the First Press',
        summary:
          'Tuck one full-back inside beside the holding DM to create central numerical superiority and clean progression.',
        inGameSetting:
          'In Possession -> Play Out of Defence + Shorter Passing + Work Ball Into Box.',
      },
    ],
    updatedAt: '2026-12-01',
  },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readCleanString(value: unknown, fallback = '', maxLen = 400): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLen) : fallback;
}

function parsePlaybookRule(raw: unknown, idx: number): PersonalPlaybookRule | null {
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

function parseCustomPlaybook(raw: unknown): PersonalPlaybook | null {
  if (!isRecord(raw)) return null;
  const id = readCleanString(raw.id, '', 64);
  const name = readCleanString(raw.name, '', 80);
  if (!id || !name) return null;

  const nonNegotiables = Array.isArray(raw.nonNegotiables)
    ? raw.nonNegotiables
        .map((item) => readCleanString(item, '', 180))
        .filter(Boolean)
        .slice(0, 8)
    : [];

  const rules = Array.isArray(raw.rules)
    ? raw.rules
        .map((r, i) => parsePlaybookRule(r, i))
        .filter((r): r is PersonalPlaybookRule => r !== null)
        .slice(0, 12)
    : [];

  return {
    id,
    name,
    subtitle: readCleanString(raw.subtitle, 'Custom manager playbook', 200),
    source: 'custom',
    preferredShape: readCleanString(raw.preferredShape, '4-3-3 DM Wide', 48),
    playingStyle: readCleanString(raw.playingStyle, '', 360),
    clubAims: readCleanString(raw.clubAims, '', 360),
    recruitmentPhilosophy: readCleanString(raw.recruitmentPhilosophy, '', 360),
    nonNegotiables,
    rules,
    updatedAt: readCleanString(raw.updatedAt, new Date().toISOString().slice(0, 10), 24),
  };
}

export function readPersonalPlaybookStore(
  storage: Pick<Storage, 'getItem'> | null = resolveBrowserStorage(),
): PersonalPlaybookStore {
  const fallback: PersonalPlaybookStore = {
    activePlaybookId: DEFAULT_PLAYBOOK_ID,
    customPlaybooks: [],
  };
  if (!storage) return fallback;
  try {
    const raw = storage.getItem(PERSONAL_PLAYBOOK_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return fallback;

    const customPlaybooks = Array.isArray(parsed.customPlaybooks)
      ? parsed.customPlaybooks
          .map(parseCustomPlaybook)
          .filter((p): p is PersonalPlaybook => p !== null)
          .slice(0, 12)
      : [];

    const validIds = new Set<string>([
      ...BUILT_IN_PLAYBOOK_TEMPLATES.map((t) => t.id),
      ...customPlaybooks.map((c) => c.id),
    ]);
    const requestedId = readCleanString(parsed.activePlaybookId, DEFAULT_PLAYBOOK_ID, 64);
    const activePlaybookId = validIds.has(requestedId) ? requestedId : DEFAULT_PLAYBOOK_ID;

    return { activePlaybookId, customPlaybooks };
  } catch {
    return fallback;
  }
}

export const PERSONAL_PLAYBOOK_UPDATED_EVENT = 'fm27:personal-playbook-updated';

export function writePersonalPlaybookStore(
  store: PersonalPlaybookStore,
  storage: Pick<Storage, 'setItem'> | null = resolveBrowserStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(PERSONAL_PLAYBOOK_STORAGE_KEY, JSON.stringify(store));
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      const evt =
        typeof CustomEvent === 'function'
          ? new CustomEvent(PERSONAL_PLAYBOOK_UPDATED_EVENT, {
              detail: { activePlaybookId: store.activePlaybookId },
            })
          : new Event(PERSONAL_PLAYBOOK_UPDATED_EVENT);
      window.dispatchEvent(evt);
    }
  } catch {
    // Ignore storage quota or private-mode errors cleanly
  }
}

export function subscribePersonalPlaybookUpdates(listener: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
    return () => {};
  }
  const onUpdate = () => listener();
  const onStorage = (event: StorageEvent) => {
    if (!event.key || event.key === PERSONAL_PLAYBOOK_STORAGE_KEY) {
      listener();
    }
  };
  window.addEventListener(PERSONAL_PLAYBOOK_UPDATED_EVENT, onUpdate);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(PERSONAL_PLAYBOOK_UPDATED_EVENT, onUpdate);
    window.removeEventListener('storage', onStorage);
  };
}

export function getAllPlaybooks(store: PersonalPlaybookStore): PersonalPlaybook[] {
  return [...BUILT_IN_PLAYBOOK_TEMPLATES, ...store.customPlaybooks];
}

export function getActivePlaybook(
  store: PersonalPlaybookStore = readPersonalPlaybookStore(),
): PersonalPlaybook {
  const all = getAllPlaybooks(store);
  return all.find((p) => p.id === store.activePlaybookId) || BUILT_IN_PLAYBOOK_TEMPLATES[0];
}

export function cloneTemplateToCustomPlaybook(
  template: PersonalPlaybook,
  customName?: string,
): PersonalPlaybook {
  const stamp = Date.now().toString(36);
  return {
    ...template,
    id: `custom-${stamp}`,
    name: (customName || `My ${template.name}`).trim().slice(0, 80),
    source: 'custom',
    nonNegotiables: [...template.nonNegotiables],
    rules: template.rules.map((r) => ({ ...r })),
    updatedAt: new Date().toISOString().slice(0, 10),
  };
}

export function createBlankCustomPlaybook(name = 'My Custom Playbook'): PersonalPlaybook {
  const stamp = Date.now().toString(36);
  return {
    id: `custom-${stamp}`,
    name: name.trim().slice(0, 80) || 'My Custom Playbook',
    subtitle: 'Personal tactical philosophy and club objectives.',
    source: 'custom',
    preferredShape: '4-3-3 DM Wide',
    playingStyle: '',
    clubAims: '',
    recruitmentPhilosophy: '',
    nonNegotiables: [],
    rules: [],
    updatedAt: new Date().toISOString().slice(0, 10),
  };
}

/**
 * Shared single-source-of-truth formatter wired into live AI Analyst prompt context.
 * Keeps output concise and grounded in the user's currently selected Playbook.
 */
export function formatActivePlaybookForAnalyst(playbook: PersonalPlaybook, maxChars = 900): string {
  const lines: string[] = [
    `[ACTIVE MANAGER PLAYBOOK: ${playbook.name} (${playbook.source === 'custom' ? 'Custom' : 'Template'})]`,
    `Preferred Shape: ${playbook.preferredShape}`,
  ];
  if (playbook.playingStyle) {
    lines.push(`Playing Style: ${playbook.playingStyle}`);
  }
  if (playbook.clubAims) {
    lines.push(`Club Aims: ${playbook.clubAims}`);
  }
  if (playbook.recruitmentPhilosophy) {
    lines.push(`Recruitment Philosophy: ${playbook.recruitmentPhilosophy}`);
  }
  if (playbook.nonNegotiables.length > 0) {
    lines.push(`Non-Negotiables: ${playbook.nonNegotiables.slice(0, 4).join(' | ')}`);
  }
  const text = lines.join('\n');
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(120, maxChars - 1)).trimEnd()}…`;
}
