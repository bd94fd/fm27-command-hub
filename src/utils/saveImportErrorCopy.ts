/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type FmSaveErrorCode =
  | 'not_fm_save'
  | 'unsupported_game'
  | 'corrupt_save'
  | 'out_of_memory'
  | 'memfs_limit'
  | 'worker_init_failed'
  | 'server_unauthorized'
  | 'server_timeout'
  | 'server_unreachable'
  | 'unknown_error';

export const SAVE_IMPORT_ERROR_COPY: Record<FmSaveErrorCode, string> = {
  not_fm_save: 'This file is not a valid Football Manager (.fm) save file.',
  unsupported_game:
    'This .fm save comes from an unsupported Football Manager version. Only FM26 and FM27 saves are supported.',
  corrupt_save:
    'This .fm save appears incomplete or is still being written by Football Manager. Save again or copy the file first.',
  out_of_memory:
    'Your browser ran out of memory while reading this save. Close extra tabs, try Fast Sync, or import on desktop.',
  memfs_limit:
    'This save is too large to read from a temporary buffer. Pick the .fm file again from the file picker so it can be read directly.',
  worker_init_failed:
    'Could not start the local save reader on your device. Check your connection and try again.',
  server_unauthorized:
    'A valid Hub access token is required to use the server save reader. Try again to enter your token, or decode the save privately on this device.',
  server_timeout:
    'The server save reader took too long to respond. Try again or decode it privately on this device.',
  server_unreachable:
    'The server save reader could not be reached. Try again or decode it privately on this device.',
  unknown_error: 'Could not finish reading this .fm save. Please try importing the file again.',
};
