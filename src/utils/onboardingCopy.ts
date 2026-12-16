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
  'Import a Football Manager 27 .fm save or an exported squad view (.html, .rtf, .csv) to unlock squad ratings, wages, an XI builder and tactical analysis.';

export const ONBOARDING_UPLOAD_HELPER =
  'Supports .fm saves and exported squad views (.html, .rtf, .csv) with all 47 attributes and wages';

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
  'Open your Squad or Scouting screen in Football Manager 27 and pick a view showing player attributes, wages and club.',
  'Press Ctrl+P (or Cmd+P on Mac) and save as Web Page (.html) or Text File (.rtf), or export a .csv table.',
  'Choose Import .fm Save or Squad View above and pick your .html, .rtf or .csv file.',
];

export const SQUAD_VIEW_EXPORT_TIP =
  'All 47 outfield and goalkeeping attributes, weekly wages and club name are read automatically when present.';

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
    'Your browser decodes the save and the file is never uploaded. Pick this on a phone, or when you would rather not send the file.',
  server:
    'The file is uploaded, decoded on the server and deleted afterwards. This suits big saves and older devices.',
} as const;

export const FAST_SYNC_HELP =
  'Shows the main numbers straight away and fills the long lists in the background.';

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
}

export function shouldShowFirstTasksStrip({
  hasLoadedSave,
  dismissedFirstTasks,
  hasNavigate,
}: FirstTasksStripVisibilityParams): boolean {
  return hasLoadedSave && !dismissedFirstTasks && hasNavigate;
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
