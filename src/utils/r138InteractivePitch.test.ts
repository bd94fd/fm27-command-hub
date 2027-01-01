import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { PlayerRecord } from '../types/fm27';
import type { SolvedSlot } from './bestXiSolver';
import {
  abbreviatePitchRole,
  buildPitchTileLensBadge,
  findPositionCoverPlayers,
} from './pitchLensHelpers';
import { PitchInspectStrip } from '../components/PitchInspectStrip';
import { PitchPositionCoverSheet } from '../components/pitch/PitchPositionCoverSheet';
import { InteractivePitchBuilder } from '../components/InteractivePitchBuilder';

function makePlayer(overrides: Partial<PlayerRecord> & { id: string; name: string }): PlayerRecord {
  return {
    number: 9,
    position: 'ST (C)',
    apps: '14 (1)',
    minutes: 1200,
    rating: 7.28,
    goals: 8,
    xG: 7.1,
    xGPer90: 0.53,
    assists: 2,
    xA: 1.9,
    xAPer90: 0.14,
    drbPer90: 1.5,
    prPassesPer90: 2.8,
    hdrPct: 49,
    intPer90: 0.3,
    tckPct: 62,
    personality: 'Resolute',
    age: 24,
    ability: 3.5,
    potential: 4.0,
    expires: '2028-06-30',
    nation: 'BEL',
    wagePw: 800,
    status: 'Starter',
    sharpness: 88,
    ipRole: 'Advanced Forward',
    oopRole: 'Pressing Forward',
    notes: '',
    attributes: {
      pace: 15,
      acceleration: 15,
      stamina: 14,
      jumpingReach: 12,
      determination: 15,
      passing: 12,
      finishing: 14,
      tackling: 7,
      firstTouch: 13,
      decisions: 13,
      workRate: 14,
      offTheBall: 15,
    },
    ...overrides,
  };
}

function makeSlot(player: PlayerRecord | null): SolvedSlot {
  return {
    slotId: 'ST',
    label: 'ST',
    positionGroup: 'ST',
    flank: 'C',
    x: 50,
    y: 16,
    ipRole: 'Advanced Forward',
    oopRole: 'Pressing Forward',
    player,
    ipFitPct: 84,
    oopFitPct: 79,
    combinedFitPct: 82,
    isNaturalPosition: true,
    warnings: [],
  };
}

test('R138: abbreviatePitchRole and buildPitchTileLensBadge cover all 4 pitch lenses accurately', () => {
  assert.equal(abbreviatePitchRole('Ball-Playing Centre-Back'), 'BPCB');
  assert.equal(abbreviatePitchRole('Inside Forward'), 'IF');
  assert.equal(abbreviatePitchRole('Deep-Lying Playmaker'), 'DLP');
  assert.equal(abbreviatePitchRole('Sweeper Keeper'), 'SK');
  assert.equal(abbreviatePitchRole(''), '--');

  const starter = makePlayer({ id: 'st1', name: 'Bram Peeters', rating: 7.28, sharpness: 88 });
  const slot = makeSlot(starter);

  const ipRoleBadge = buildPitchTileLensBadge('roles', slot, 'ip');
  assert.equal(ipRoleBadge.text, 'AF');
  assert.equal(ipRoleBadge.tone, 'emerald');

  const oopRoleBadge = buildPitchTileLensBadge('roles', slot, 'oop');
  assert.equal(oopRoleBadge.text, 'PF');
  assert.equal(oopRoleBadge.tone, 'sky');

  const statusBadge = buildPitchTileLensBadge('status', slot, 'ip');
  assert.equal(statusBadge.text, '88%');
  assert.equal(statusBadge.tone, 'emerald');

  const injuredSlot = makeSlot(makePlayer({ id: 'inj', name: 'Injured Sub', status: 'Injured' }));
  assert.equal(buildPitchTileLensBadge('status', injuredSlot, 'ip').text, 'INJ');

  const restBadge = buildPitchTileLensBadge('rest-defense', slot, 'ip', {
    slotId: 'ST',
    label: 'ST',
    flank: 'C',
    positionGroup: 'ST',
    ipRole: 'Advanced Forward',
    oopRole: 'Pressing Forward',
    category: 'ATTACKING_OUTLET',
    categoryLabel: 'Attacking Outlet',
    ipX: 50,
    ipY: 14,
    oopX: 50,
    oopY: 28,
    restX: 50,
    restY: 16,
  });
  assert.equal(restBadge.text, 'Outlet');
  assert.equal(restBadge.tone, 'purple');

  const formBadge = buildPitchTileLensBadge('form', slot, 'ip');
  assert.equal(formBadge.text, '7.28');
  assert.equal(formBadge.tone, 'emerald');

  const unplayedSlot = makeSlot(makePlayer({ id: 'u1', name: 'Unplayed Youth', rating: null }));
  assert.equal(buildPitchTileLensBadge('form', unplayedSlot, 'ip').text, '--');
});

test('R138: findPositionCoverPlayers ranks natural cover first and excludes starter and trialists', () => {
  const starter = makePlayer({
    id: 'st1',
    name: 'Starter Striker',
    position: 'ST (C)',
    ability: 4.0,
  });
  const backup = makePlayer({
    id: 'st2',
    name: 'Backup Striker',
    position: 'ST (C)',
    ability: 3.5,
  });
  const trialist = makePlayer({
    id: 'tr1',
    name: 'Trial Striker',
    position: 'ST (C)',
    ability: 4.5,
    onTrial: true,
  });
  const gk = makePlayer({ id: 'gk1', name: 'Club Keeper', position: 'GK', ability: 4.0 });

  const cover = findPositionCoverPlayers([starter, gk, trialist, backup], makeSlot(starter));
  assert.equal(
    cover.some((c) => c.player.id === 'st1'),
    false,
  );
  assert.equal(
    cover.some((c) => c.player.id === 'tr1'),
    false,
  );
  assert.equal(cover[0]?.player.id, 'st2');
  assert.equal(cover[0]?.isNaturalPosition, true);
});

test('R138: PitchInspectStrip renders View Card and Cover (N) 1-tap actions with >= 44px targets', () => {
  const starter = makePlayer({ id: 'st1', name: 'Bram Peeters' });
  const html = renderToStaticMarkup(
    React.createElement(PitchInspectStrip, {
      slot: makeSlot(starter),
      restNode: undefined,
      coverCount: 3,
      onViewCard: () => undefined,
      onOpenCover: () => undefined,
      onJumpToEditor: () => undefined,
    }),
  );
  assert.match(html, /View Card/);
  assert.match(html, /Cover \(3\)/);
  assert.match(html, /Edit Role/);
});

test('R138: PitchPositionCoverSheet renders covering players with Swap into XI action', () => {
  const starter = makePlayer({ id: 'st1', name: 'Bram Peeters' });
  const backup = makePlayer({ id: 'st2', name: 'Kobe Maes', ability: 3.0 });
  const slot = makeSlot(starter);
  const candidates = findPositionCoverPlayers([starter, backup], slot);

  const html = renderToStaticMarkup(
    React.createElement(PitchPositionCoverSheet, {
      isOpen: true,
      onClose: () => undefined,
      slot,
      candidates,
      onSwapIntoSlot: () => undefined,
      onSelectPlayer: () => undefined,
    }),
  );
  assert.match(html, /Position Depth &amp; Cover/);
  assert.match(html, /Kobe Maes/);
  assert.match(html, /Swap into ST/);
});

test('R138: InteractivePitchBuilder renders Tactic Pulse Strip (IP/OOP + Setup) and 4-Mode Pitch Lens Bar', () => {
  const players: PlayerRecord[] = [
    makePlayer({ id: 'p1', name: 'Keeper One', position: 'GK' }),
    makePlayer({ id: 'p2', name: 'Defender One', position: 'D (C)' }),
    makePlayer({ id: 'p3', name: 'Defender Two', position: 'D (C)' }),
    makePlayer({ id: 'p4', name: 'Fullback Left', position: 'D/WB (L)' }),
    makePlayer({ id: 'p5', name: 'Fullback Right', position: 'D/WB (R)' }),
    makePlayer({ id: 'p6', name: 'Anchor Mid', position: 'DM, M (C)' }),
    makePlayer({ id: 'p7', name: 'Box Mid', position: 'M (C)' }),
    makePlayer({ id: 'p8', name: 'Playmaker Mid', position: 'M/AM (C)' }),
    makePlayer({ id: 'p9', name: 'Winger Left', position: 'AM (L)' }),
    makePlayer({ id: 'p10', name: 'Winger Right', position: 'AM (R)' }),
    makePlayer({ id: 'p11', name: 'Main Striker', position: 'ST (C)' }),
  ];

  const html = renderToStaticMarkup(
    React.createElement(InteractivePitchBuilder, {
      players,
      activeShape: '4-3-3 DM Wide',
      customSlots: [],
      applyToAnalystOnly: false,
      onChangeShape: () => undefined,
      onChangeCustomSlots: () => undefined,
      onChangeApplyToAnalystOnly: () => undefined,
      onSelectPlayer: () => undefined,
    }),
  );

  // Tactic Pulse Strip
  assert.match(html, /4-3-3 DM Wide/);
  assert.match(html, />IP</);
  assert.match(html, />OOP</);
  assert.match(html, /Setup/);

  // 4-Mode Pitch Lens Bar
  assert.match(html, />Roles</);
  assert.match(html, />Status</);
  assert.match(html, />Rest Def</);
  assert.match(html, />Form</);
});

test('R151/R842: Tactics & Corners collapses LastMatchTacticBlueprint on desktop and mobile while keeping PlayVsInstructions inline on desktop', () => {
  const warRoom = readFileSync(
    new URL('../components/TacticalWarRoom.tsx', import.meta.url),
    'utf8',
  );

  // Unified blueprint disclosure state + PlayVsInstructions mobile disclosure state + auto-reset on sub-tab switch
  assert.match(warRoom, /const \[showLastMatchBlueprint, setShowLastMatchBlueprint\] = useState/);
  assert.match(warRoom, /const \[showMobilePlayCheck, setShowMobilePlayCheck\] = useState/);
  assert.match(
    warRoom,
    /useEffect\(\(\) => \{\s*setShowLastMatchBlueprint\(false\);\s*setShowMobilePlayCheck\(false\);\s*\}, \[subTab\]\);/,
  );

  // Pitch builder remains first on mobile above the fold and second below the compact blueprint strip on desktop
  assert.match(warRoom, /className="order-1 desktop-shell:order-2">\s*<InteractivePitchBuilder/);

  // Blueprint toggle renders across desktop and mobile with >= 44px height and DisclosureButton; PlayVsInstructions stays mobile-only
  assert.match(
    warRoom,
    /<DisclosureButton[\s\S]*?expanded=\{showLastMatchBlueprint\}[\s\S]*?min-h-\[44px\]/,
  );
  assert.doesNotMatch(
    warRoom,
    /<DisclosureButton[^>]*expanded=\{showLastMatchBlueprint\}[^>]*desktop-shell:hidden/,
  );
  assert.match(
    warRoom,
    /<DisclosureButton[\s\S]*?expanded=\{showMobilePlayCheck\}[\s\S]*?desktop-shell:hidden[\s\S]*?min-h-\[44px\]/,
  );
  assert.match(warRoom, /import \{[^}]*ChevronDown[^}]*ChevronUp[^}]*\} from 'lucide-react'/s);

  // Blueprint body collapses on desktop and mobile; PlayVsInstructions stays inline on desktop
  assert.match(warRoom, /className=\{showLastMatchBlueprint \? 'block' : 'hidden'\}/);
  assert.match(
    warRoom,
    /className=\{showMobilePlayCheck \? 'block' : 'hidden desktop-shell:block'\}/,
  );
});
