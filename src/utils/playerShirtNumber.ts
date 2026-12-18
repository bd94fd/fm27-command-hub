/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { PlayerRecord } from '../types/fm27';

export function getRealShirtNumber(player: PlayerRecord): number | null {
  if (
    typeof player.number === 'number' &&
    Number.isFinite(player.number) &&
    player.number >= 1 &&
    player.number <= 99
  ) {
    // Avoid misleading #1 on outfield players when a list index leaked as kit number
    const isGk = (player.position || '').toUpperCase().includes('GK');
    if (player.number === 1 && !isGk) return null;
    return player.number;
  }
  return null;
}
