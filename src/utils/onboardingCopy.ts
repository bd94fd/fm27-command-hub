/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * First-run words. Kept out of the component so the copy can be read, tested and
 * changed without touching layout, and so a plain-English check is possible.
 */

import { resolveBrowserStorage, type StorageLike } from './browserStorage';
import type { NavTab } from './navigationUrl';

export const ONBOARDING_TITLE = 'Start with your save or squad view';

export const ONBOARDING_INTRO =
  'Import a Football Manager 27 .fm save or an exported squad view (.html, .rtf, .csv), or explore a sample club first to unlock squad ratings, wages, an XI builder and tactical analysis.';

export const ONBOARDING_UPLOAD_HELPER =
  'Supports .fm saves and exported squad views (.html, .rtf, .csv) with all 47 attributes and wages';

export const SAMPLE_CLUB_HELPER =
  'Sample club loads on demand and never mixes with your real saves.';

export const STARTER_CSV_TEMPLATE_HREF = '/fm27-starter-squad-template.csv';
export const STARTER_CSV_TEMPLATE_FILENAME = 'fm27-starter-squad-template.csv';

export interface SaveFileLocation {
  platform: string;
  path: string;
}

export const SAVE_FILE_LOCATIONS: SaveFileLocation[] = [
  {
    platform: 'Windows',
    path: 'Documents → Sports Interactive → Football Manager 27 → games',
  },
  {
    platform: 'Mac',
    path: 'Library → Application Support → Sports Interactive → Football Manager 27 → games',
  },
];

export const SAVE_FILE_FALLBACK =
  'Game Pass and custom installs can keep the folder somewhere else. Search your drive for files ending in .fm.';

export const SQUAD_VIEW_EXPORT_STEPS: string[] = [
  'Upload your .fm save directly above for full club, tactics, staff, and contract parsing without exporting views.',
  'Or open your Squad screen in Football Manager 27, use a community .fmf view exporter to save a .csv or .html table, or fill in the starter CSV template below.',
  'Choose Import .fm Save or Squad View above and pick your .csv, .html, or .rtf file to map attributes, form, and wages automatically.',
];

export const SQUAD_VIEW_EXPORT_TIP =
  'Sports Interactive removed native print-to-export starting in FM26. Use direct .fm import for full club data, or download the starter CSV template below for the exact supported column headers.';

export interface OnboardingStep {
  id: 'find' | 'import' | 'wait';
  title: string;
  body: string;
}

export const ONBOARDING_STEPS: OnboardingStep[] = [
  {
    id: 'find',
    title: 'Pick a save or view',
    body: 'Use your .fm save or export a squad view from FM27 as HTML, RTF, or CSV.',
  },
  {
    id: 'import',
    title: 'Import it here',
    body: 'Choose Import .fm Save or Squad View. View exports load instantly with attributes, wages, and club info.',
  },
  {
    id: 'wait',
    title: 'Review your data',
    body: 'Squad views load instantly, while full .fm saves fill in panel by panel.',
  },
];

export const DECODE_HELP = {
  local:
    'Default on desktop and mobile. Your browser decodes the save directly on this device and the file is never uploaded.',
  server:
    'The file is uploaded, decoded on the server and deleted afterwards. This suits big saves and older devices.',
} as const;

export const FAST_SYNC_HELP =
  'Loads your squad and core numbers faster by skipping opponent scouting, market scans, and season match stats until you run Full Sync.';

export interface FirstTask {
  id: string;
  label: string;
  hint: string;
  tab: NavTab;
}

export const FIRST_TASKS: FirstTask[] = [
  {
    id: 'ratings',
    label: 'See who is in form',
    hint: 'Squad ratings, durability and minutes per goal.',
    tab: 'squad',
  },
  {
    id: 'xi',
    label: 'Build your best XI',
    hint: 'Shape, roles and dead-ball takers that fit your squad.',
    tab: 'tactics',
  },
  {
    id: 'contracts',
    label: 'Sort out contracts',
    hint: 'Who to keep, who to sell, and who leaves for nothing.',
    tab: 'recruitment',
  },
];

export const FM27_FIRST_TASKS_DISMISSED_KEY = 'fm27_first_tasks_dismissed_v1';

export interface FirstTasksStripVisibilityParams {
  hasLoadedSave: boolean;
  dismissedFirstTasks: boolean;
  hasNavigate: boolean;
  isReturningHydratedSave?: boolean;
}

export function shouldShowFirstTasksStrip({
  hasLoadedSave,
  dismissedFirstTasks,
  hasNavigate,
  isReturningHydratedSave = false,
}: FirstTasksStripVisibilityParams): boolean {
  return hasLoadedSave && !dismissedFirstTasks && hasNavigate && !isReturningHydratedSave;
}

export function readFirstTasksDismissed(
  storage: Pick<StorageLike, 'getItem'> | null = resolveBrowserStorage(),
): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(FM27_FIRST_TASKS_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

export function persistFirstTasksDismissed(
  storage: Pick<StorageLike, 'setItem'> | null = resolveBrowserStorage(),
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(FM27_FIRST_TASKS_DISMISSED_KEY, '1');
    return true;
  } catch {
    return false;
  }
}

export function clearFirstTasksDismissed(
  storage: Pick<StorageLike, 'removeItem'> | null = resolveBrowserStorage(),
): boolean {
  if (!storage) return false;
  try {
    storage.removeItem(FM27_FIRST_TASKS_DISMISSED_KEY);
    return true;
  } catch {
    return false;
  }
}
