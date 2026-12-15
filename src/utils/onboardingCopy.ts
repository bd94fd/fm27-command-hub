/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * First-run words. Kept out of the component so the copy can be read, tested and
 * changed without touching layout, and so a plain-English check is possible.
 */

import type { NavTab } from './navigationUrl';

export const ONBOARDING_TITLE = 'Start with your save or squad view';

export const ONBOARDING_INTRO =
  'Import a Football Manager 27 .fm save or a Ctrl+P squad view (.html, .rtf, .csv) to unlock squad ratings, wages, an XI builder and tactical analysis.';

export const ONBOARDING_UPLOAD_HELPER =
  'Supports .fm saves and Ctrl+P view exports (.html, .rtf, .csv) with all 47 attributes and wages';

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
    body: 'Use your .fm save or press Ctrl+P in FM27 to export your squad as HTML, RTF, or CSV.',
  },
  {
    id: 'import',
    title: 'Import it here',
    body: 'Choose Import .fm Save or Squad View. View exports load instantly with attributes, wages, and club info.',
  },
  {
    id: 'wait',
    title: 'Wait for the sync',
    body: 'The screen fills in panel by panel as it decodes, so you can keep this screen open.',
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
