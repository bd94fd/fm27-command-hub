import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { InteractivePitchBuilder } from '../components/InteractivePitchBuilder';
import { PitchInspectStrip } from '../components/PitchInspectStrip';
import type { PlayerRecord } from '../types/fm27';
import type { SolvedSlot } from '../utils/bestXiSolver';

function makePlayer(overrides: Partial<PlayerRecord> & { id: string; name: string }): PlayerRecord {
  const { id, name, ...rest } = overrides;
  return {
    id,
    name,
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
    ...rest,
  };
}

function makeSquad(): PlayerRecord[] {
  return [
    makePlayer({ id: 'p1', name: 'Bart Verbruggen', position: 'GK' }),
    makePlayer({ id: 'p2', name: 'Jan Paul van Hecke', position: 'D (C)' }),
    makePlayer({ id: 'p3', name: 'Lewis Dunk', position: 'D (C)' }),
    makePlayer({ id: 'p4', name: 'Ferdi Kadioglu', position: 'D/WB (L)' }),
    makePlayer({ id: 'p5', name: 'Joel Veltman', position: 'D/WB (R)' }),
    makePlayer({ id: 'p6', name: 'Carlos Baleba', position: 'DM, M (C)' }),
    makePlayer({ id: 'p7', name: 'Matt O Riley', position: 'M (C)' }),
    makePlayer({ id: 'p8', name: 'Mats Wieffer', position: 'M/AM (C)' }),
    makePlayer({ id: 'p9', name: 'Kaoru Mitoma', position: 'AM (L)' }),
    makePlayer({ id: 'p10', name: 'Georginio Rutter', position: 'AM (R)' }),
    makePlayer({ id: 'p11', name: 'Matteo Rossi', position: 'ST (C)' }),
  ];
}

test('R249: InteractivePitchBuilder uses semantic role="radiogroup" lens bar, collapsed Setup drawer, and swipe-isolated pitch canvas', () => {
  const html = renderToStaticMarkup(
    React.createElement(InteractivePitchBuilder, {
      players: makeSquad(),
      activeShape: '4-3-3 DM Wide',
      customSlots: [],
      customTacticPresets: [
        { id: 'home', name: 'Home', shape: '4-3-3 DM Wide', slots: [] },
        { id: 'away', name: 'Away', shape: '4-3-3 DM Wide', slots: [] },
        { id: 'hold', name: 'Hold Lead', shape: '4-3-3 DM Wide', slots: [] },
      ],
      activeTacticPresetId: 'home',
      onSelectTacticPreset: () => undefined,
      onRenameTacticPreset: () => undefined,
      onDuplicateTacticPreset: () => undefined,
      applyToAnalystOnly: false,
      onChangeShape: () => undefined,
      onChangeCustomSlots: () => undefined,
      onChangeApplyToAnalystOnly: () => undefined,
    }),
  );

  // Zero duplicate role="tablist" inside InteractivePitchBuilder; lens uses role="radiogroup" + 4 role="radio"
  assert.doesNotMatch(html, /role="tablist"/);
  assert.match(html, /role="radiogroup"[^>]*aria-label="Pitch view lens"/);
  const radioMatches = html.match(/role="radio"/g) ?? [];
  assert.equal(radioMatches.length, 4);

  // Setup toggle starts collapsed across all viewports
  assert.match(html, /aria-expanded="false"[^>]*aria-controls="[^"]*-setup-drawer"/);

  // Named presets and Swap Players are folded into the top command bar
  assert.match(html, />Home</);
  assert.match(html, />Away</);
  assert.match(html, />Hold Lead</);
  assert.match(html, />Swap Players</);

  // Pitch canvas opts out of swipe navigation and tiles expose data-pitch-slot-id + surname title
  assert.match(html, /data-swipe-ignore="true"/);
  assert.match(html, /data-pitch-slot-id="ST"/);
  assert.match(html, /title="Matteo Rossi"/);
});

test('R249: PitchInspectStrip exposes title tooltips on player name and IP/OOP summary with >= 44px mobile controls', () => {
  const player = makePlayer({ id: 'p11', name: 'Matteo Rossi', position: 'ST (C)' });
  const slot: SolvedSlot = {
    slotId: 'ST',
    label: 'ST',
    positionGroup: 'Striker',
    flank: 'C',
    x: 50,
    y: 12,
    ipRole: 'Channel Forward',
    oopRole: 'Pressing Forward',
    player,
    ipFitPct: 78,
    oopFitPct: 74,
    combinedFitPct: 76,
    isNaturalPosition: true,
    warnings: [],
  };

  const html = renderToStaticMarkup(
    React.createElement(PitchInspectStrip, {
      slot,
      restNode: undefined,
      coverCount: 2,
      onViewCard: () => undefined,
      onOpenCover: () => undefined,
      onJumpToEditor: () => undefined,
    }),
  );

  assert.match(html, /title="Matteo Rossi"/);
  assert.match(html, /title="IP: Channel Forward · OOP: Pressing Forward"/);
  assert.match(html, /min-h-\[44px\]/);
});

test('R249: useMobileSwipeNav excludes [draggable="true"] elements and InteractivePitchBuilder wires pointer drag-and-swap', () => {
  const swipeSrc = readFileSync(new URL('../hooks/useMobileSwipeNav.ts', import.meta.url), 'utf8');
  const pitchSrc = readFileSync(
    new URL('../components/InteractivePitchBuilder.tsx', import.meta.url),
    'utf8',
  );

  assert.match(swipeSrc, /\[data-swipe-ignore="true"\],\s*\[draggable="true"\]/);
  assert.match(pitchSrc, /onPointerDown=/);
  assert.match(pitchSrc, /onPointerMove=/);
  assert.match(pitchSrc, /onPointerUp=/);
  assert.match(pitchSrc, /onPointerCancel=/);
  assert.match(pitchSrc, /data-swipe-ignore="true"/);
  assert.doesNotMatch(pitchSrc, /useRovingTablist/);
});

test('R322/R594: InteractivePitchBuilder command bar wraps on mobile and desktop without lg:flex-nowrap clipping', () => {
  const pitchSrc = readFileSync(
    new URL('../components/InteractivePitchBuilder.tsx', import.meta.url),
    'utf8',
  );

  assert.match(
    pitchSrc,
    /className="flex flex-wrap items-center justify-start sm:justify-between gap-1\.5 sm:gap-2/,
  );
  assert.match(
    pitchSrc,
    /className="contents sm:flex sm:flex-wrap sm:items-center sm:gap-1\.5 sm:min-w-0"/,
  );
  assert.match(
    pitchSrc,
    /className="contents sm:flex sm:flex-wrap sm:items-center sm:gap-1\.5 sm:min-w-0 sm:ml-auto"/,
  );
  assert.doesNotMatch(
    pitchSrc,
    /className="flex flex-wrap lg:flex-nowrap items-center justify-start sm:justify-between/,
  );
  assert.doesNotMatch(
    pitchSrc,
    /className="contents sm:flex sm:flex-wrap lg:flex-nowrap sm:items-center/,
  );
  assert.match(pitchSrc, /aria-label="Formation preset shape"[\s\S]{0,450}?min-w-0 max-w-full/);
  assert.doesNotMatch(pitchSrc, /className="flex items-center gap-1\.5 shrink-0 ml-auto"/);
});

test('R623: InteractivePitchBuilder collapses secondary below-pitch panels behind 44px mobile disclosures', () => {
  const pitchSrc = readFileSync(
    new URL('../components/InteractivePitchBuilder.tsx', import.meta.url),
    'utf8',
  );

  assert.match(pitchSrc, /expanded=\{showMobileTeamInstructions\}/);
  assert.match(pitchSrc, /controlsId=\{mobileTeamInstructionsId\}/);
  assert.match(pitchSrc, /showMobileTeamInstructions \? 'block' : 'hidden desktop-shell:block'/);

  assert.match(pitchSrc, /expanded=\{showMobileSlotEditor\}/);
  assert.match(pitchSrc, /controlsId=\{mobileSlotEditorId\}/);
  assert.match(pitchSrc, /showMobileSlotEditor \? 'block' : 'hidden desktop-shell:block'/);
  assert.match(pitchSrc, /setShowMobileSlotEditor\(true\)/);

  assert.match(pitchSrc, /expanded=\{showMobileDiagnostics\}/);
  assert.match(pitchSrc, /controlsId=\{mobileDiagnosticsId\}/);
  assert.match(pitchSrc, /showMobileDiagnostics \? 'block' : 'hidden desktop-shell:block'/);
});

test('R702: InteractivePitchBuilder uses compact Rest Def pill with full tooltip, mutually exclusive drawers, Setup DisclosureButton active styling, and Escape dismissal', () => {
  const html = renderToStaticMarkup(
    React.createElement(InteractivePitchBuilder, {
      players: makeSquad(),
      activeShape: '4-3-3 DM Wide',
      customSlots: [],
      customTacticPresets: [
        { id: 'home', name: 'Home', shape: '4-3-3 DM Wide', slots: [] },
        { id: 'away', name: 'Away', shape: '4-3-3 DM Wide', slots: [] },
        { id: 'hold', name: 'Hold Lead', shape: '4-3-3 DM Wide', slots: [] },
      ],
      activeTacticPresetId: 'home',
      onSelectTacticPreset: () => undefined,
      onRenameTacticPreset: () => undefined,
      onDuplicateTacticPreset: () => undefined,
      applyToAnalystOnly: false,
      onChangeShape: () => undefined,
      onChangeCustomSlots: () => undefined,
      onChangeApplyToAnalystOnly: () => undefined,
    }),
  );

  // Desktop Rest Defence pill omits duplicated formation name while preserving full label in title tooltip
  assert.match(html, /title="[^"]*Rest-Defense Base \(4-3-3 DM Wide\) · \d+"/);
  assert.match(html, />\d+-\d+ Rest Def · \d+</);

  const pitchSrc = readFileSync(
    new URL('../components/InteractivePitchBuilder.tsx', import.meta.url),
    'utf8',
  );
  // Single mutually exclusive drawer state replaces independent booleans
  assert.match(pitchSrc, /useState<'none' \| 'setup' \| 'fit-retraining'>\('none'\)/);
  // Escape closes whichever drawer is open while preserving !renamingPresetId
  assert.match(pitchSrc, /if \(activeDrawer === 'none'\) return;/);
  assert.match(
    pitchSrc,
    /if \(event\.key === 'Escape' && !renamingPresetId\)\s*\{\s*setActiveDrawer\('none'\);/,
  );
  // Setup uses DisclosureButton with R647 translucent emerald active styling
  assert.match(
    pitchSrc,
    /<DisclosureButton\s+alwaysMounted[\s\S]*?expanded=\{showSetup\}[\s\S]*?controlsId=\{setupDrawerId\}[\s\S]*?bg-emerald-500\/15 border-emerald-500\/40/,
  );
});
