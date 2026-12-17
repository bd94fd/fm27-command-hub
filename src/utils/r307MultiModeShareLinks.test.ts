import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SharedReportView } from '../components/SharedReportView.tsx';
import { ShareReportModal } from '../components/ShareReportModal.tsx';
import { FORMATION_PRESETS } from './bestXiSolver.ts';
import { FORMATION_SLOT_COORDS, resolveShareSlotCoords } from './formationCoords.ts';
import { buildShareableShortlistOptions } from './shortlistShareBuilder.ts';
import {
  SHARE_MAX_SHORTLIST_TARGETS,
  SHARE_MAX_TACTIC_SLOTS,
  SHARE_TOKEN_MAX_LENGTH,
  buildClubSharePayloadV2,
  buildShareSummary,
  buildShortlistSharePayload,
  buildTacticsSharePayload,
  decodeSharePayload,
  describeSharePayload,
  encodeSharePayloadWithBudget,
  encodeShareSummary,
  type ShortlistShareTargetInput,
  type TacticsShareSlotInput,
} from './shareSummary.ts';
import type { PlayerRecord, ShortlistRecord } from '../types/fm27.ts';
import type { RecruitmentTarget } from '../types/fmSave.ts';

function makeElevenSlots(): TacticsShareSlotInput[] {
  const preset = FORMATION_PRESETS['4-3-3 DM Wide'];
  const names = [
    'David Raya',
    'Ben White',
    'William Saliba',
    'Gabriel Magalhaes',
    'Jurrien Timber',
    'Declan Rice',
    'Mikel Merino',
    'Martin Odegaard',
    'Bukayo Saka',
    'Gabriel Martinelli',
    'Kai Havertz',
  ];
  return preset.map((tpl, idx) => ({
    slotId: tpl.slotId,
    label: tpl.label,
    playerName: names[idx],
    ipRole: tpl.defaultIpRole,
    oopRole: tpl.defaultOopRole,
    ipFitPct: 88 + (idx % 7),
    oopFitPct: 84 + (idx % 6),
    combinedFitPct: 86 + (idx % 8),
    abilityStars: 4.0 + (idx % 3) * 0.5,
  }));
}

function makeShortlistTargets(count: number): ShortlistShareTargetInput[] {
  return Array.from({ length: count }, (_, idx) => ({
    name: `Target Player ${idx + 1}`,
    position: idx % 2 === 0 ? 'AMR' : 'ST',
    age: 19 + (idx % 9),
    currentClub: `Club ${idx + 1} FC`,
    tierLabel: idx < 3 ? 'Priority' : idx < 8 ? 'Strong Fit' : 'Watchlist',
    bestIpRole: idx % 2 === 0 ? 'Inside Forward' : 'Channel Forward',
    ipRoleFitPct: 90 - idx,
    feeLabel: idx % 4 === 0 ? 'Free' : `€${12 + idx}M`,
    contractLabel: idx % 4 === 0 ? 'Free Agent' : 'Jun 2028',
  }));
}

test('R307: formationCoords matches FORMATION_PRESETS x/y/label for every formation and provides safe fallback', () => {
  for (const [formation, presetSlots] of Object.entries(FORMATION_PRESETS)) {
    const coords = FORMATION_SLOT_COORDS[formation];
    assert.ok(coords, `Missing FORMATION_SLOT_COORDS for ${formation}`);
    assert.equal(coords.length, presetSlots.length);
    for (let i = 0; i < presetSlots.length; i += 1) {
      assert.equal(coords[i].slotId, presetSlots[i].slotId);
      assert.equal(coords[i].label, presetSlots[i].label);
      assert.equal(coords[i].x, presetSlots[i].x);
      assert.equal(coords[i].y, presetSlots[i].y);
    }
  }

  const fallbackKnown = resolveShareSlotCoords('Custom 4-1-4-1', 'DM', 'DM', 5);
  assert.deepEqual(fallbackKnown, { x: 50, y: 60 });

  const fallbackUnknown = resolveShareSlotCoords('Custom 3-3-4', 'X99', 'X99', 2);
  assert.ok(fallbackUnknown.x > 0 && fallbackUnknown.x < 100);
  assert.ok(fallbackUnknown.y > 0 && fallbackUnknown.y < 100);
});

test('R307: v2 tactics payload round-trips cleanly within 3,000-char limit and describes all 11 slots', () => {
  const payload = buildTacticsSharePayload({
    clubName: 'Arsenal FC',
    saveDate: '14 Dec 2026',
    formation: '4-3-3 DM Wide',
    presetName: 'Home',
    mentality: 'Positive',
    restDefenseStructure: '2-3 Rest-Defence',
    restDefenseScore: 84,
    avgFitPct: 91,
    teamInstructions: {
      inPossession: ['Shorter Passing', 'Higher Tempo', 'Work Ball Into Box'],
      inTransition: ['Counter-Press', 'Roll It Out'],
      outOfPossession: ['High Press', 'Higher Defensive Line'],
    },
    slots: makeElevenSlots(),
    generatedAt: new Date('2026-12-16T12:00:00Z'),
  });

  const encoded = encodeSharePayloadWithBudget(payload);
  assert.ok(encoded.token);
  assert.ok(encoded.length <= SHARE_TOKEN_MAX_LENGTH);
  assert.equal(encoded.trimmed, false);

  const decoded = decodeSharePayload(encoded.token);
  assert.ok(decoded && decoded.v === 2 && decoded.mode === 'tactics');
  assert.equal(decoded.club, 'Arsenal FC');
  assert.equal(decoded.f, '4-3-3 DM Wide');
  assert.equal(decoded.p, 'Home');
  assert.equal(decoded.m, 'Positive');
  assert.equal(decoded.rd, 84);
  assert.equal(decoded.rds, '2-3 Rest-Defence');
  assert.equal(decoded.af, 91);
  assert.equal(decoded.slots.length, 11);
  assert.deepEqual(decoded.ti?.ip, ['Shorter Passing', 'Higher Tempo', 'Work Ball Into Box']);

  const disclosure = describeSharePayload(decoded).join(' | ');
  assert.match(disclosure, /4-3-3 DM Wide/);
  assert.match(disclosure, /All 11 starting slots/);
  assert.match(disclosure, /no raw CA\/PA/i);
});

test('R307: v2 shortlist payload round-trips cleanly and trims gracefully when exceeding 15 targets or 3,000 chars', () => {
  const targets22 = makeShortlistTargets(22);
  const payload = buildShortlistSharePayload({
    clubName: 'Arsenal FC',
    saveDate: '14 Dec 2026',
    shortlistName: 'Summer 2027 Wingers & Strikers',
    description: 'Primary attacking targets vetted for pace, pressing work-rate, and resale value.',
    currency: '€',
    targets: targets22,
    generatedAt: new Date('2026-12-16T12:00:00Z'),
  });

  const encoded = encodeSharePayloadWithBudget(payload, targets22.length);
  assert.ok(encoded.token);
  assert.ok(encoded.length <= SHARE_TOKEN_MAX_LENGTH);
  assert.equal(encoded.trimmed, true);
  assert.ok(encoded.trimReasons.some((r) => /15 of 22/i.test(r)));

  const decoded = decodeSharePayload(encoded.token);
  assert.ok(decoded && decoded.v === 2 && decoded.mode === 'shortlist');
  assert.equal(decoded.targets.length, SHARE_MAX_SHORTLIST_TARGETS);
  assert.equal(decoded.total, 22);
  assert.equal(decoded.targets[0].n, 'Target Player 1');

  // Extreme verbose targets + long note must still deterministically fit <= 3,000 chars
  const verboseTargets: ShortlistShareTargetInput[] = Array.from({ length: 15 }, (_, idx) => ({
    name: `Alexander-Maximilian Longname-${idx + 1}`,
    position: 'AMR / AML / ST',
    age: 21,
    currentClub: `Real Deportivo Internacional ${idx + 1}`,
    tierLabel: 'Priority Target Tier',
    bestIpRole: 'Inverted Wing-Back Attacking Role',
    ipRoleFitPct: 88,
    feeLabel: '€125.0M + Addons',
    contractLabel: 'Expires Jun 2030',
  }));
  const verbosePayload = buildShortlistSharePayload({
    clubName: 'Real Madrid Club de Futbol',
    saveDate: '14 Dec 2026',
    shortlistName: 'Ultra Detailed European Recruitment List',
    description: 'Very detailed scouting note '.repeat(10),
    targets: verboseTargets,
  });
  const trimmedVerbose = encodeSharePayloadWithBudget(verbosePayload, verboseTargets.length);
  assert.ok(trimmedVerbose.token);
  assert.ok(trimmedVerbose.length <= SHARE_TOKEN_MAX_LENGTH);
  assert.equal(trimmedVerbose.trimmed, true);
  assert.ok(trimmedVerbose.trimReasons.length > 0);
});

test('R307: v2 tactics payload trims deterministically when instruction lists and names are oversized', () => {
  const longSlots: TacticsShareSlotInput[] = makeElevenSlots().map((slot, idx) => ({
    ...slot,
    playerName: `Jean-Baptiste VeryLongSurname ${idx + 1}`,
    ipRole: 'Complete Inverted Playmaking Wing-Back',
    oopRole: 'Aggressive Pressing Screening Defender',
  }));
  const payload = buildTacticsSharePayload({
    clubName: 'Arsenal Football Club London',
    saveDate: '14 Dec 2026',
    formation: '4-3-3 DM Wide',
    presetName: 'High-Press European Away',
    mentality: 'Very Attacking',
    restDefenseStructure: '2-3 High Rest-Defence',
    restDefenseScore: 79,
    avgFitPct: 88,
    teamInstructions: {
      inPossession: [
        'Much Shorter Passing',
        'Extremely High Tempo',
        'Play Out Of Defence',
        'Work Ball Into Box',
        'Overlap Left',
        'Overlap Right',
        'Be More Expressive',
        'Pass Into Space',
      ],
      inTransition: [
        'Counter-Press',
        'Counter',
        'Distribute Quickly',
        'Roll It Out',
        'Distribute To Centre-Backs',
        'Distribute To Full-Backs',
      ],
      outOfPossession: [
        'Much Higher Defensive Line',
        'High Press',
        'Trigger Press Much More Often',
        'Prevent Short GK Distribution',
        'Step Up More',
        'Get Stuck In',
      ],
    },
    slots: longSlots,
  });

  const encoded = encodeSharePayloadWithBudget(payload);
  assert.ok(encoded.token);
  assert.ok(encoded.length <= SHARE_TOKEN_MAX_LENGTH);
  assert.equal(encoded.trimmed, true);
  assert.ok(encoded.trimReasons.length > 0);

  const decoded = decodeSharePayload(encoded.token);
  assert.ok(decoded && decoded.v === 2 && decoded.mode === 'tactics');
  assert.equal(decoded.slots.length, SHARE_MAX_TACTIC_SLOTS);
});

test('R307: Zero Raw CA/PA Guarantee and strict defensive validation reject hostile payloads', () => {
  // Malformed / invalid v2 tokens return null
  assert.equal(decodeSharePayload(null), null);
  assert.equal(decodeSharePayload(''), null);
  assert.equal(decodeSharePayload('not valid!'), null);
  assert.equal(
    decodeSharePayload(
      Buffer.from(JSON.stringify({ v: 2, mode: 'unknown', club: 'X' })).toString('base64url'),
    ),
    null,
  );
  assert.equal(
    decodeSharePayload(
      Buffer.from(JSON.stringify({ v: 2, mode: 'tactics', club: 'X', f: '', slots: [] })).toString(
        'base64url',
      ),
    ),
    null,
  );
  assert.equal(
    decodeSharePayload(
      Buffer.from(
        JSON.stringify({ v: 2, mode: 'shortlist', club: 'X', name: '', targets: [] }),
      ).toString('base64url'),
    ),
    null,
  );

  // Injected raw CA/PA fields in a crafted v2 tactics token must be stripped on decode
  const hostileTacticsToken = Buffer.from(
    JSON.stringify({
      v: 2,
      mode: 'tactics',
      club: 'Arsenal FC',
      saveDate: '14 Dec 2026',
      created: '2026-12-16',
      f: '4-3-3 DM Wide',
      rd: 150,
      af: -10,
      ca: 185,
      pa: 196,
      slots: Array.from({ length: 12 }, (_, idx) => ({
        id: `S${idx}`,
        l: `P${idx}`,
        n: `Player ${idx}`,
        ip: 'Winger',
        oop: 'Tracking Winger',
        f: 120,
        s: 9.9,
        ca: 172,
        pa: 190,
      })),
    }),
    'utf8',
  ).toString('base64url');

  const decodedTactics = decodeSharePayload(hostileTacticsToken);
  assert.ok(decodedTactics && decodedTactics.v === 2 && decodedTactics.mode === 'tactics');
  assert.equal(decodedTactics.slots.length, SHARE_MAX_TACTIC_SLOTS);
  assert.equal(decodedTactics.rd, 100);
  assert.equal(decodedTactics.af, 0);
  assert.equal(decodedTactics.slots[0].f, 100);
  assert.equal(decodedTactics.slots[0].s, 5);
  const serializedTactics = JSON.stringify(decodedTactics);
  assert.doesNotMatch(serializedTactics, /"ca"|"pa"|currentAbility|potentialAbility/);

  // Injected raw CA/PA fields in a crafted v2 shortlist token must be stripped on decode
  const hostileShortlistToken = Buffer.from(
    JSON.stringify({
      v: 2,
      mode: 'shortlist',
      club: 'Arsenal FC',
      saveDate: '14 Dec 2026',
      created: '2026-12-16',
      name: 'Striker Targets',
      targets: Array.from({ length: 16 }, (_, idx) => ({
        n: `T${idx}`,
        p: 'ST',
        a: 99,
        cl: 'Ajax',
        t: 'Top',
        r: 'CF',
        f: 145,
        fe: '€2M',
        co: '2028',
        ca: 155,
        pa: 188,
      })),
    }),
    'utf8',
  ).toString('base64url');

  const decodedShortlist = decodeSharePayload(hostileShortlistToken);
  assert.ok(decodedShortlist && decodedShortlist.v === 2 && decodedShortlist.mode === 'shortlist');
  assert.equal(decodedShortlist.targets.length, SHARE_MAX_SHORTLIST_TARGETS);
  assert.equal(decodedShortlist.targets[0].a, null); // age 99 clamped out of [14, 55]
  assert.equal(decodedShortlist.targets[0].f, 100);
  const serializedShortlist = JSON.stringify(decodedShortlist);
  assert.doesNotMatch(serializedShortlist, /"ca"|"pa"|currentAbility|potentialAbility/);
});

test('R307: SharedReportView renders v2 tactics pitch, v2 shortlist, v2 club, and legacy v1 club in isolated SSR', () => {
  // 1. v2 tactics
  const tacticsPayload = buildTacticsSharePayload({
    clubName: 'Arsenal FC',
    saveDate: '14 Dec 2026',
    formation: '4-3-3 DM Wide',
    presetName: 'Home',
    mentality: 'Positive',
    restDefenseStructure: '2-3 Rest-Defence',
    restDefenseScore: 84,
    avgFitPct: 91,
    teamInstructions: {
      inPossession: ['Shorter Passing', 'Higher Tempo'],
      inTransition: ['Counter-Press'],
      outOfPossession: ['High Press'],
    },
    slots: makeElevenSlots(),
    generatedAt: new Date('2026-12-16T12:00:00Z'),
  });
  const tacticsToken = encodeSharePayloadWithBudget(tacticsPayload).token!;
  const tacticsHtml = renderToStaticMarkup(
    React.createElement(SharedReportView, {
      rawToken: tacticsToken,
      onOpenOwnHub: () => {},
    }),
  );
  assert.match(tacticsHtml, /^<main\b/);
  assert.match(tacticsHtml, /Arsenal FC/);
  assert.match(tacticsHtml, /Tactic link/);
  assert.match(tacticsHtml, /Rest-Defence 84\/100/);
  assert.match(tacticsHtml, /In-Possession/);
  assert.match(tacticsHtml, /Out-of-Possession/);
  assert.match(tacticsHtml, /Dual-Phase/);
  assert.match(tacticsHtml, /Shorter Passing/);
  assert.match(tacticsHtml, /Counter-Press/);
  assert.match(tacticsHtml, /High Press/);
  assert.match(tacticsHtml, /Saliba/);
  assert.match(tacticsHtml, /Isolated read-only view/);
  assert.doesNotMatch(tacticsHtml, /Current Ability|Potential Ability/i);

  // 2. v2 shortlist
  const shortlistPayload = buildShortlistSharePayload({
    clubName: 'Arsenal FC',
    saveDate: '14 Dec 2026',
    shortlistName: 'Right Wing Targets',
    description: 'Left-footed inside forwards under 24',
    targets: makeShortlistTargets(4),
    generatedAt: new Date('2026-12-16T12:00:00Z'),
  });
  const shortlistToken = encodeSharePayloadWithBudget(shortlistPayload).token!;
  const shortlistHtml = renderToStaticMarkup(
    React.createElement(SharedReportView, {
      rawToken: shortlistToken,
      onOpenOwnHub: () => {},
    }),
  );
  assert.match(shortlistHtml, /^<main\b/);
  assert.match(shortlistHtml, /Shortlist link/);
  assert.match(shortlistHtml, /Right Wing Targets/);
  assert.match(shortlistHtml, /Target Player 1/);
  assert.match(shortlistHtml, /Inside Forward/);
  assert.match(shortlistHtml, /Priority/);
  assert.match(shortlistHtml, /zero raw CA\/PA/i);

  // 3. v2 club
  const clubV2Payload = buildClubSharePayloadV2({
    clubName: 'Inter Milan',
    saveDate: '01 Feb 2027',
    players: [{ name: 'Lautaro Martinez', position: 'ST', rating: 7.75 }],
    staff: [{ id: 1 }],
    finances: {
      currencySymbol: '€',
      payroll: { wagePayrollWeekly: 1_800_000, wageBudgetWeekly: 2_000_000 },
      cash: { balanceAmount: 35_000_000, runwayLabel: '16 months' },
    },
    generatedAt: new Date('2026-12-16T12:00:00Z'),
  });
  const clubV2Token = encodeSharePayloadWithBudget(clubV2Payload).token!;
  const clubV2Html = renderToStaticMarkup(
    React.createElement(SharedReportView, {
      rawToken: clubV2Token,
      onOpenOwnHub: () => {},
    }),
  );
  assert.match(clubV2Html, /^<main\b/);
  assert.match(clubV2Html, /Inter Milan/);
  assert.match(clubV2Html, /Lautaro Martinez/);
  assert.match(clubV2Html, /EUR €/);

  // 4. Legacy v1 club decoded directly via rawToken
  const legacyV1 = buildShareSummary({
    clubName: 'Wrexham AFC',
    saveDate: '01 Sep 2026',
    players: [{ name: 'Paul Mullin', position: 'ST', rating: 7.55 }],
    staff: [{ id: 1 }],
    generatedAt: new Date('2026-10-01T12:00:00Z'),
  });
  const legacyV1Token = encodeShareSummary(legacyV1)!;
  const legacyHtml = renderToStaticMarkup(
    React.createElement(SharedReportView, {
      rawToken: legacyV1Token,
      onOpenOwnHub: () => {},
    }),
  );
  assert.match(legacyHtml, /^<main\b/);
  assert.match(legacyHtml, /Wrexham AFC/);
  assert.match(legacyHtml, /Paul Mullin/);
});

test('R307: buildShareableShortlistOptions resolves saved shortlists and in-game targets with visible-only fields', () => {
  const shortlists: ShortlistRecord[] = [
    {
      id: 'sl-1',
      name: 'Summer Wingers',
      description: 'Direct wide forwards',
      playerIds: ['1001', 'p-squad-1'],
      createdAt: '2026-12-10',
    },
  ];
  const recruitmentTargets: RecruitmentTarget[] = [
    {
      uid: 1001,
      name: 'Nico Williams',
      age: 24,
      nationality: 'ESP',
      primaryPosition: 'AML',
      currentClub: 'Athletic Club',
      isFreeAgent: false,
      contractExpiryMonths: 18,
      expires: 'Jun 2028',
      transferValue: 58_000_000,
      demandedWageEur: 180_000,
      attributes: {
        pace: 18,
        acceleration: 18,
        dribbling: 17,
        crossing: 15,
        finishing: 14,
        offTheBall: 16,
      },
    },
  ];
  const players: PlayerRecord[] = [
    {
      id: 'p-squad-1',
      name: 'Ethan Nwaneri',
      position: 'AMR',
      age: 19,
      nation: 'ENG',
      ability: 3.5,
      potential: 5.0,
      status: 'Hot Prospect',
      wagePw: 45_000,
      expires: 'Jun 2030',
      ipRole: 'Inside Forward',
      attributes: {
        pace: 15,
        acceleration: 16,
        dribbling: 16,
        passing: 15,
        vision: 15,
        finishing: 14,
      },
    } as unknown as PlayerRecord,
  ];

  const options = buildShareableShortlistOptions({
    shortlists,
    recruitmentTargets,
    players,
    clubName: 'Arsenal FC',
    currency: '€',
  });

  assert.equal(options.length, 2);
  assert.equal(options[0].name, 'Summer Wingers');
  assert.equal(options[0].targets.length, 2);
  assert.equal(options[0].targets[0].name, 'Nico Williams');
  assert.equal(options[0].targets[0].feeLabel, '€58.00M');
  assert.equal(options[0].targets[1].name, 'Ethan Nwaneri');
  assert.equal(options[0].targets[1].feeLabel, 'In-Squad');
  assert.equal(options[1].name, 'In-Game & Tracked Targets');
  assert.equal(options[1].targets.length, 1);
});

test('R387: tactics restDefenseStructure labels up to 48 chars round-trip intact and overflow trims without unclosed parentheses', () => {
  const intactRds = '2-3 Rest-Defence (2 CB + 1 DM + 2 FB)';
  assert.ok(intactRds.length > 32 && intactRds.length <= 48);

  const payload = buildTacticsSharePayload({
    clubName: 'Arsenal FC',
    saveDate: '14 Dec 2026',
    formation: '4-3-3 DM Wide',
    restDefenseStructure: intactRds,
    restDefenseScore: 86,
    avgFitPct: 90,
    slots: makeElevenSlots(),
    generatedAt: new Date('2026-12-16T12:00:00Z'),
  });
  assert.equal(payload.rds, intactRds);

  const encoded = encodeSharePayloadWithBudget(payload);
  assert.ok(encoded.token);
  const decoded = decodeSharePayload(encoded.token);
  assert.ok(decoded && decoded.v === 2 && decoded.mode === 'tactics');
  assert.equal(decoded.rds, intactRds);

  const overflowingRds = '2-3-5 High Rest-Defence Structure (2 CB + 3 Midfielders + GK Sweeper)';
  const overflowPayload = buildTacticsSharePayload({
    clubName: 'Arsenal FC',
    saveDate: '14 Dec 2026',
    formation: '4-3-3 DM Wide',
    restDefenseStructure: overflowingRds,
    restDefenseScore: 80,
    avgFitPct: 88,
    slots: makeElevenSlots(),
  });
  assert.ok(overflowPayload.rds);
  assert.ok(overflowPayload.rds.length <= 48);
  assert.equal(overflowPayload.rds, '2-3-5 High Rest-Defence Structure');
  assert.equal(
    (overflowPayload.rds.match(/\(/g) ?? []).length,
    (overflowPayload.rds.match(/\)/g) ?? []).length,
  );
});

test('R387: ShareReportModal disables all four export/share buttons and shows guidance when shortlist has zero targets', () => {
  const assertFourExportButtonsState = (html: string, shouldBeDisabled: boolean) => {
    const labels = [
      'Download Shortlist CSV',
      'Save Shortlist PNG',
      'Print / PDF Shortlist',
      'Share shortlist link',
    ];
    for (const label of labels) {
      const idx = html.indexOf(label);
      assert.ok(idx !== -1, `Expected button containing "${label}"`);
      const openTagStart = html.lastIndexOf('<button', idx);
      assert.ok(openTagStart !== -1, `Expected <button> tag for "${label}"`);
      const openTagEnd = html.indexOf('>', openTagStart);
      const openTag = html.slice(openTagStart, openTagEnd + 1);
      if (shouldBeDisabled) {
        assert.match(openTag, /\bdisabled=""/, `Expected "${label}" button to be disabled`);
      } else {
        assert.doesNotMatch(openTag, /\bdisabled=""/, `Expected "${label}" button to be enabled`);
      }
    }
  };

  // 1. No saved shortlists and no recruitment targets
  const emptyHtml = renderToStaticMarkup(
    React.createElement(ShareReportModal, {
      isOpen: true,
      onClose: () => {},
      clubName: 'Arsenal FC',
      saveDate: '14 Dec 2026',
      players: [],
      staff: [],
      matches: [],
      shortlists: [],
      trackedTargets: [],
      initialKind: 'shortlist',
    }),
  );
  assert.match(emptyHtml, /No saved shortlists or recruitment targets yet/);
  assertFourExportButtonsState(emptyHtml, true);

  // 2. Saved shortlist exists but contains zero targets
  const zeroTargetSavedShortlist: ShortlistRecord[] = [
    {
      id: 'sl-empty',
      name: 'Winter Watchlist',
      description: 'Empty list',
      playerIds: [],
      createdAt: '2026-12-14',
    },
  ];
  const zeroTargetHtml = renderToStaticMarkup(
    React.createElement(ShareReportModal, {
      isOpen: true,
      onClose: () => {},
      clubName: 'Arsenal FC',
      saveDate: '14 Dec 2026',
      players: [],
      staff: [],
      matches: [],
      shortlists: zeroTargetSavedShortlist,
      trackedTargets: [],
      initialKind: 'shortlist',
    }),
  );
  assert.match(zeroTargetHtml, /Winter Watchlist \(0 targets\)/);
  assert.match(zeroTargetHtml, /No saved shortlists or recruitment targets yet/);
  assertFourExportButtonsState(zeroTargetHtml, true);

  // 3. Non-empty shortlist keeps all four export/share buttons enabled
  const populatedHtml = renderToStaticMarkup(
    React.createElement(ShareReportModal, {
      isOpen: true,
      onClose: () => {},
      clubName: 'Arsenal FC',
      saveDate: '14 Dec 2026',
      players: [],
      staff: [],
      matches: [],
      shortlists: [],
      trackedTargets: [
        {
          uid: 1001,
          name: 'Nico Williams',
          age: 24,
          nationality: 'ESP',
          primaryPosition: 'AML',
          currentClub: 'Athletic Club',
          isFreeAgent: false,
          contractExpiryMonths: 18,
          expires: 'Jun 2028',
          transferValue: 58_000_000,
          demandedWageEur: 180_000,
          attributes: { pace: 18, acceleration: 18, dribbling: 17 },
        },
      ],
      initialKind: 'shortlist',
    }),
  );
  assert.doesNotMatch(populatedHtml, /No saved shortlists or recruitment targets yet/);
  assertFourExportButtonsState(populatedHtml, false);
});
