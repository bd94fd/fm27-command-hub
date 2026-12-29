import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CurrencyProvider } from '../context/CurrencyContext.tsx';
import type { PlayerRecord } from '../types/fm27';
import type { RecruitmentTarget } from '../types/fmSave';
import {
  ATTRIBUTE_FILTER_OPTIONS,
  CANONICAL_IP_ROLES,
  CANONICAL_OOP_ROLES,
  formatCompactFeeInput,
  formatInputNumber,
  hasActiveNumericRange,
  matchesNumericRange,
  parseCompactMoneyInput,
  parseOptionalNumericInput,
  readPlayerAttributeValue,
  scorePlayerRoleFit,
} from './playerFilterPredicates.ts';
import {
  buildShortlistSearchHaystack,
  computeShortlistRoleFitMaps,
  countActiveShortlistAdvancedFilters,
  EMPTY_SHORTLIST_ADVANCED_FILTERS,
  findShortlistNearMisses,
  matchesCustomPlayerFilters,
  matchesShortlistAdvancedFilters,
  matchesShortlistSearch,
  readShortlistHeightCm,
  readShortlistNationality,
  readShortlistPreferredFoot,
  readShortlistReleaseClause,
  readShortlistTargetAttribute,
  type ShortlistAdvancedFilters,
} from './shortlistFilterEngine.ts';
import { normalizeCompanionStoresBackup } from '../services/companionStores.ts';
import {
  createShortlistFilterPreset,
  deleteShortlistFilterPreset,
  loadShortlistFilterPresets,
  renameShortlistFilterPreset,
  saveShortlistFilterPresets,
  SHORTLIST_FILTER_PRESETS_STORAGE_KEY,
} from './shortlistFilterPresets.ts';
import {
  mapParsedPlayersToRecruitmentTargets,
  mergeRecruitmentTargetsByName,
  parseFmStructuredExport,
  parseTransferValueToAmount,
} from './fmFileImporter.ts';
import { evaluateInGameShortlist } from './shortlistAdviceEngine.ts';
import { buildSquadTransferAudit } from './transferAudit.ts';
import { useFmFileIngest, type FmFileIngestOptions } from '../hooks/useFmFileIngest.ts';
import { ShortlistView } from '../components/recruitment/ShortlistView.tsx';

function makeMemoryStorage(): {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
  store: Map<string, string>;
} {
  const store = new Map<string, string>();
  return {
    store,
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value);
    },
    removeItem: (key) => {
      store.delete(key);
    },
  };
}

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'p-1',
    number: 8,
    name: 'Samir Kovač',
    position: 'M (C)',
    apps: '18',
    minutes: 1440,
    rating: 7.2,
    goals: 4,
    xG: 3.1,
    xGPer90: 0.19,
    assists: 6,
    xA: 4.5,
    xAPer90: 0.28,
    drbPer90: 1.4,
    prPassesPer90: 6.2,
    hdrPct: 52,
    intPer90: 1.9,
    tckPct: 76,
    personality: 'Resolute',
    age: 22,
    ability: 3.5,
    potential: 4.5,
    expires: '30/06/2028',
    contractExpiryMonths: 14,
    nation: 'Croatia',
    wagePw: 8500,
    status: 'Starter',
    ipRole: 'Deep-Lying Playmaker',
    oopRole: 'Pressing Midfielder',
    notes: '',
    attributes: {
      pace: 14,
      acceleration: 14,
      stamina: 15,
      passing: 16,
      vision: 16,
      firstTouch: 15,
      decisions: 15,
      technique: 15,
      composure: 14,
      workRate: 15,
      tackling: 13,
      marking: 12,
      positioning: 13,
      anticipation: 14,
      offTheBall: 14,
      dribbling: 14,
      finishing: 11,
      determination: 16,
      teamwork: 15,
      balance: 14,
      agility: 14,
      strength: 13,
      naturalFitness: 14,
      concentration: 14,
      bravery: 13,
      aggression: 12,
      crossing: 12,
      heading: 10,
      jumpingReach: 11,
      longShots: 13,
      flair: 13,
      leadership: 12,
      corners: 11,
      freeKicks: 11,
      penalties: 11,
      longThrows: 8,
    },
    ...overrides,
  };
}

function makeTarget(
  overrides: Partial<RecruitmentTarget> & { uid: number; name: string; primaryPosition: string },
): RecruitmentTarget {
  return {
    age: 22,
    nationality: 'England',
    currentClub: 'Bristol Rovers',
    currentWagePw: 5000,
    transferValue: 3_500_000,
    transferValueState: 'ok',
    demandedWageEur: 5000,
    contractExpiryMonths: 11,
    isFreeAgent: false,
    personality: 'Resolute',
    secondaryPositions: [],
    attributes: {
      pace: 15,
      acceleration: 15,
      stamina: 15,
      passing: 16,
      vision: 16,
      firstTouch: 15,
      decisions: 15,
      technique: 15,
      composure: 14,
      workRate: 15,
      tackling: 13,
      positioning: 13,
      anticipation: 14,
      teamwork: 15,
      determination: 16,
    },
    ...overrides,
  };
}

function buildAdviceItems(targets: RecruitmentTarget[], squad: PlayerRecord[] = [makePlayer()]) {
  const audit = buildSquadTransferAudit(squad, '01/07/2026');
  return evaluateInGameShortlist({
    shortlistTargets: targets,
    squadPlayers: squad,
    audit,
  });
}

test('R305: playerFilterPredicates covers 47 attributes, compact money, and numeric bounds without raw CA/PA', () => {
  assert.equal(ATTRIBUTE_FILTER_OPTIONS.length, 47);
  assert.equal(
    ATTRIBUTE_FILTER_OPTIONS.some((opt) =>
      /\b(ca|pa|current ability|potential ability)\b/i.test(opt.label),
    ),
    false,
  );
  assert.ok(CANONICAL_IP_ROLES.length > 10);
  assert.ok(CANONICAL_OOP_ROLES.length > 5);

  assert.equal(hasActiveNumericRange(undefined), false);
  assert.equal(hasActiveNumericRange({ min: null, max: null }), false);
  assert.equal(hasActiveNumericRange({ min: 18, max: null }), true);

  assert.equal(matchesNumericRange(21, { min: 18, max: 23 }), true);
  assert.equal(matchesNumericRange(24, { min: 18, max: 23 }), false);
  assert.equal(matchesNumericRange(null, { min: 18, max: 23 }), false);
  assert.equal(matchesNumericRange(null, { min: null, max: null }), true);

  assert.equal(parseOptionalNumericInput(''), null);
  assert.equal(parseOptionalNumericInput('21'), 21);
  assert.equal(parseOptionalNumericInput('abc'), null);

  assert.equal(parseCompactMoneyInput('8M'), 8_000_000);
  assert.equal(parseCompactMoneyInput('£2.5M'), 2_500_000);
  assert.equal(parseCompactMoneyInput('750K'), 750_000);
  assert.equal(parseCompactMoneyInput('0'), 0);
  assert.equal(parseCompactMoneyInput(''), null);

  assert.equal(formatInputNumber(null), '');
  assert.equal(formatInputNumber(14), '14');
  assert.equal(formatCompactFeeInput(null), '');
  assert.equal(formatCompactFeeInput(8_000_000), '8M');
  assert.equal(formatCompactFeeInput(2_500_000), '2.5M');
  assert.equal(formatCompactFeeInput(750_000), '750K');

  const player = makePlayer();
  assert.equal(readPlayerAttributeValue(player.attributes, 'attr_passing'), 16);

  const dlpFit = scorePlayerRoleFit(player, 'Deep-Lying Playmaker', 'in');
  assert.ok(dlpFit !== null && dlpFit >= 60);
});

test('R305: shortlistFilterPresets supports save, load, rename, delete, and malformed storage recovery', () => {
  const storage = makeMemoryStorage();
  assert.deepEqual(loadShortlistFilterPresets(storage), []);
  assert.deepEqual(loadShortlistFilterPresets(null), []);

  const created = createShortlistFilterPreset([], {
    name: 'U23 Ball-Playing CM',
    tierFilter: 'ACTIONABLE',
    posFilter: 'CM',
    ranges: {
      age: { min: 18, max: 23 },
      wage: { min: null, max: 15_000 },
      fee: { min: null, max: 8_000_000 },
      expiryMonths: { min: null, max: 18 },
    },
    ipRole: 'Deep-Lying Playmaker',
    oopRole: 'ALL',
    roleMatchMode: 'fit',
    roleFitMinPct: 75,
    attributeRules: [{ id: 'a1', key: 'attr_passing', min: 15, max: null }],
  });

  assert.deepEqual(saveShortlistFilterPresets(created.next, storage), {
    ok: true,
    quotaExceeded: false,
    unavailable: false,
  });
  const loaded = loadShortlistFilterPresets(storage);
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].name, 'U23 Ball-Playing CM');
  assert.equal(loaded[0].ranges.fee?.max, 8_000_000);
  assert.equal(loaded[0].attributeRules[0].key, 'attr_passing');

  const renamed = renameShortlistFilterPreset(loaded, loaded[0].id, 'U23 DLP Targets');
  assert.equal(renamed[0].name, 'U23 DLP Targets');
  const unchangedRename = renameShortlistFilterPreset(renamed, renamed[0].id, '   ');
  assert.equal(unchangedRename[0].name, 'U23 DLP Targets');

  const deleted = deleteShortlistFilterPreset(renamed, renamed[0].id);
  assert.equal(deleted.length, 0);

  storage.setItem(SHORTLIST_FILTER_PRESETS_STORAGE_KEY, '{bad json');
  assert.deepEqual(loadShortlistFilterPresets(storage), []);
});

test('R459: createShortlistFilterPreset and renameShortlistFilterPreset truncate oversized names consistently with schema normalization', () => {
  const storage = makeMemoryStorage();
  const oversizedCreateName = `  ${'A'.repeat(84)}  `;
  const created = createShortlistFilterPreset([], {
    name: oversizedCreateName,
    ranges: {},
    ipRole: 'ALL',
    oopRole: 'ALL',
    roleMatchMode: 'fit',
    roleFitMinPct: 75,
    attributeRules: [],
  });

  assert.equal(created.preset.name.length, 80);
  assert.equal(created.preset.name, 'A'.repeat(80));
  assert.equal(created.next[0].name, 'A'.repeat(80));

  saveShortlistFilterPresets(created.next, storage);
  const reloaded = loadShortlistFilterPresets(storage);
  assert.equal(reloaded.length, 1);
  assert.equal(reloaded[0].name, created.preset.name);

  const oversizedRename = `  ${'B'.repeat(96)}  `;
  const renamed = renameShortlistFilterPreset(reloaded, reloaded[0].id, oversizedRename);
  assert.equal(renamed[0].name.length, 80);
  assert.equal(renamed[0].name, 'B'.repeat(80));

  const blankCreate = createShortlistFilterPreset([], {
    name: '    ',
    ranges: {},
    ipRole: 'ALL',
    oopRole: 'ALL',
    roleMatchMode: 'fit',
    roleFitMinPct: 75,
    attributeRules: [],
  });
  assert.equal(blankCreate.preset.name, 'Saved Filter');
});

test('R305: shortlistFilterEngine filters ranges, IP/OOP roles, attributes, custom players, unset imported fields, and near misses', () => {
  const idealTarget = makeTarget({
    uid: 101,
    name: 'Luka Petković',
    primaryPosition: 'M (C)',
    age: 21,
    currentWagePw: 6000,
    demandedWageEur: 6000,
    transferValue: 4_000_000,
    contractExpiryMonths: 10,
  });
  const olderTarget = makeTarget({
    uid: 102,
    name: 'Marco Rossi',
    primaryPosition: 'M (C)',
    age: 26,
    currentWagePw: 6000,
    demandedWageEur: 6000,
    transferValue: 4_000_000,
    contractExpiryMonths: 10,
  });
  const sparseImportedTarget = makeTarget({
    uid: -123456,
    name: 'Sparse Scout',
    primaryPosition: 'M (C)',
    shortlistOrigin: 'scouting_view_import',
    age: null,
    currentWagePw: null,
    demandedWageEur: 0,
    transferValue: null,
    transferValueState: 'unset',
    contractExpiryMonths: 0,
    expires: null,
    attributes: { passing: 16 },
  });

  const summary = buildAdviceItems([idealTarget, olderTarget, sparseImportedTarget]);
  assert.equal(summary.items.length, 3);

  // Sparse imported target must NOT invent values for omitted attributes
  const sparseItem = summary.items.find((i) => i.target.name === 'Sparse Scout')!;
  assert.equal(readShortlistTargetAttribute(sparseItem, 'attr_passing'), 16);
  assert.equal(readShortlistTargetAttribute(sparseItem, 'attr_pace'), null);

  // R548: strict 1..20 bounds, rounding, zero-direct legacy fallback, and scouting_view_import isolation
  const strictImportedTarget = makeTarget({
    uid: -123457,
    name: 'Strict Edge Scout',
    primaryPosition: 'M (C)',
    shortlistOrigin: 'scouting_view_import',
    attributes: {
      pace: 0,
      keyPace: 15.6,
      vision: 25,
      keyVision: 22,
      decisions: 0,
      keyDecision: 14.4,
      stamina: 0.4,
      passing: 16.5,
    },
  });
  const strictSummary = buildAdviceItems([strictImportedTarget]);
  const strictItem = strictSummary.items[0]!;
  assert.equal(readShortlistTargetAttribute(strictItem, 'attr_pace'), 16);
  assert.equal(readShortlistTargetAttribute(strictItem, 'attr_vision'), null);
  assert.equal(readShortlistTargetAttribute(strictItem, 'attr_decisions'), 14);
  assert.equal(readShortlistTargetAttribute(strictItem, 'attr_stamina'), null);
  assert.equal(readShortlistTargetAttribute(strictItem, 'attr_passing'), 17);
  // scouting_view_import must never fall back to syntheticPlayer attributes
  assert.equal(readShortlistTargetAttribute(strictItem, 'attr_finishing'), null);

  // R906: unscouted blank targets across every shortlist origin never pass attribute or role-fit filters
  const blankOrigins = [
    'in_game_shortlist',
    'manual_tracked',
    'save_market_scan',
    undefined,
  ] as const;
  for (const origin of blankOrigins) {
    const blankTarget = makeTarget({
      uid: 90620 + blankOrigins.indexOf(origin),
      name: `Blank ${origin ?? 'default'}`,
      primaryPosition: 'M (C)',
      shortlistOrigin: origin,
      attributes: {},
    });
    const blankSummary = buildAdviceItems([blankTarget]);
    const blankItem = blankSummary.items[0]!;
    assert.equal(readShortlistTargetAttribute(blankItem, 'attr_pace'), null);
    assert.equal(readShortlistTargetAttribute(blankItem, 'attr_corners'), null);
    assert.equal(readShortlistTargetAttribute(blankItem, 'attr_naturalFitness'), null);

    const blankFitMaps = computeShortlistRoleFitMaps([blankItem], [], {
      roleMatchMode: 'fit',
      ipRole: 'Box-to-Box Midfielder',
      oopRole: 'Central Midfielder',
    });
    assert.equal(blankFitMaps.ipRoleFitByKey.size, 0);
    assert.equal(blankFitMaps.oopRoleFitByKey.size, 0);

    const baseBlankFilters: ShortlistAdvancedFilters = {
      ranges: {
        age: { min: null, max: null },
        wage: { min: null, max: null },
        fee: { min: null, max: null },
        expiryMonths: { min: null, max: null },
      },
      ipRole: 'ALL',
      oopRole: 'ALL',
      roleMatchMode: 'fit',
      roleFitMinPct: 40,
      attributeRules: [],
    };
    assert.equal(
      matchesShortlistAdvancedFilters(blankItem, {
        ...baseBlankFilters,
        attributeRules: [{ id: 'r-pace', key: 'attr_pace', min: 10, max: null }],
      }),
      false,
    );
    assert.equal(
      matchesShortlistAdvancedFilters(blankItem, {
        ...baseBlankFilters,
        attributeRules: [{ id: 'r-corners', key: 'attr_corners', min: null, max: 8 }],
      }),
      false,
    );
    assert.equal(
      matchesShortlistAdvancedFilters(blankItem, {
        ...baseBlankFilters,
        attributeRules: [{ id: 'r-nf', key: 'attr_naturalFitness', min: 11, max: null }],
      }),
      false,
    );
    assert.equal(
      matchesShortlistAdvancedFilters(
        blankItem,
        { ...baseBlankFilters, ipRole: 'Box-to-Box Midfielder' },
        blankFitMaps,
      ),
      false,
    );
  }

  const filters: ShortlistAdvancedFilters = {
    ranges: {
      age: { min: 18, max: 23 },
      wage: { min: null, max: 10_000 },
      fee: { min: null, max: 6_000_000 },
      expiryMonths: { min: null, max: 18 },
    },
    ipRole: 'Deep-Lying Playmaker',
    oopRole: 'ALL',
    roleMatchMode: 'fit',
    roleFitMinPct: 65,
    attributeRules: [{ id: 'rule-pass', key: 'attr_passing', min: 15, max: null }],
  };

  assert.equal(countActiveShortlistAdvancedFilters(filters), 6);

  const fitMaps = computeShortlistRoleFitMaps(summary.items, [makePlayer()], filters);
  const matched = summary.items.filter((item) =>
    matchesShortlistAdvancedFilters(item, filters, fitMaps),
  );
  assert.deepEqual(
    matched.map((m) => m.target.name),
    ['Luka Petković'],
  );

  // Near misses should explain Marco Rossi missing only Age (26 vs <=23) and offer clear_range action
  const nearMisses = findShortlistNearMisses({
    allItems: summary.items,
    matchedItems: matched,
    tierFilter: 'ALL',
    posFilter: 'ALL',
    search: '',
    trackedTargets: [],
    advancedFilters: filters,
    ipRoleFitByKey: fitMaps.ipRoleFitByKey,
    oopRoleFitByKey: fitMaps.oopRoleFitByKey,
    limit: 3,
  });
  assert.equal(nearMisses.length, 1);
  assert.equal(nearMisses[0].item.target.name, 'Marco Rossi');
  assert.equal(nearMisses[0].relaxAction?.kind, 'clear_range');
  if (nearMisses[0].relaxAction?.kind === 'clear_range') {
    assert.equal(nearMisses[0].relaxAction.field, 'age');
  }

  // Custom shortlist PlayerRecord filtering (with set vs unset marketValue)
  const customPlayerUnsetFee = makePlayer({ id: 'custom-unset', age: 22, wagePw: 8000 });
  assert.equal(
    matchesCustomPlayerFilters(customPlayerUnsetFee, {
      posFilter: 'CM',
      search: 'Samir',
      advancedFilters: filters,
      fitMaps,
    }),
    false,
  );
  const customPlayer = makePlayer({
    id: 'custom-1',
    age: 22,
    wagePw: 8000,
    marketValue: 4_000_000,
  });
  assert.equal(
    matchesCustomPlayerFilters(customPlayer, {
      posFilter: 'CM',
      search: 'Samir',
      advancedFilters: filters,
      fitMaps,
    }),
    true,
  );
  assert.equal(
    matchesCustomPlayerFilters(customPlayer, {
      posFilter: 'ST',
      search: '',
      advancedFilters: EMPTY_SHORTLIST_ADVANCED_FILTERS,
    }),
    false,
  );
});

test('R305: fmFileImporter maps HTML/CSV/RTF scouting views cleanly with deduplication, unset fields, and zero raw CA/PA', () => {
  assert.equal(parseTransferValueToAmount('£5.2M'), 5_200_000);
  assert.equal(parseTransferValueToAmount('€850K'), 850_000);
  assert.equal(parseTransferValueToAmount('£2M - £4M'), 3_000_000);
  assert.equal(parseTransferValueToAmount('£0'), 0);
  assert.equal(parseTransferValueToAmount('Not for Sale'), undefined);
  assert.equal(parseTransferValueToAmount('-'), undefined);

  const htmlExport = `
    <table>
      <tr><th>Name</th><th>Position</th><th>Club</th><th>Age</th><th>Wage</th><th>Transfer Value</th><th>Expires</th><th>CA</th><th>Pas</th><th>Vis</th><th>Pac</th></tr>
      <tr><td>Diego Silva</td><td>M (C), DM</td><td>Porto B</td><td>20</td><td>£4,500 p/w</td><td>£3.2M</td><td>30/06/2027</td><td>142</td><td>16</td><td>15</td><td>14</td></tr>
      <tr><td>Jonas Berg</td><td>D (C)</td><td>Free Agent</td><td>-</td><td>-</td><td>-</td><td>-</td><td>135</td><td>12</td><td>11</td><td>13</td></tr>
    </table>
  `;
  const parsedHtml = parseFmStructuredExport(htmlExport, 'scouting_view.html');
  assert.equal(parsedHtml.parsedPlayers.length, 2);
  // Raw CA 142/135 must be rejected (Zero Raw CA/PA)
  assert.equal(parsedHtml.parsedPlayers[0].ability, undefined);
  assert.equal(parsedHtml.parsedPlayers[1].ability, undefined);

  const targetsHtml = mapParsedPlayersToRecruitmentTargets(parsedHtml.parsedPlayers, {
    referenceDate: '01/07/2026',
  });
  assert.equal(targetsHtml.length, 2);
  assert.equal(targetsHtml[0].shortlistOrigin, 'scouting_view_import');
  assert.ok(targetsHtml[0].uid < 0);
  assert.equal(targetsHtml[0].currentClub, 'Porto B');
  assert.equal(targetsHtml[0].transferValue, 3_200_000);
  assert.equal(targetsHtml[0].currentWagePw, 4500);
  assert.equal(targetsHtml[0].age, 20);
  assert.equal(targetsHtml[0].contractExpiryMonths, 11);
  assert.equal(targetsHtml[0].attributes.passing, 16);
  // Omitted attributes stay undefined (never invented)
  assert.equal(targetsHtml[0].attributes.finishing, undefined);

  // Free agent with omitted fields leaves age/wage/value unset
  assert.equal(targetsHtml[1].isFreeAgent, true);
  assert.equal(targetsHtml[1].age, null);
  assert.equal(targetsHtml[1].currentWagePw, null);
  assert.equal(targetsHtml[1].transferValue, null);
  assert.equal(targetsHtml[1].transferValueState, 'unset');

  // Multi-file merge deduplicates by normalized name and enriches omitted fields
  const csvExport = `Name,Position,Club,Age,Wage,Pas,Vis,Fin\nDiego Silva,M (C),Porto B,20,£4500 p/w,16,15,13\nKofi Mensah,ST (C),Nordsjaelland,19,£3000 p/w,12,13,15`;
  const parsedCsv = parseFmStructuredExport(csvExport, 'scouting_strikers.csv');
  const targetsCsv = mapParsedPlayersToRecruitmentTargets(parsedCsv.parsedPlayers);
  const merged = mergeRecruitmentTargetsByName(targetsHtml, targetsCsv);
  assert.equal(merged.length, 3);
  const diego = merged.find((t) => t.name === 'Diego Silva')!;
  assert.equal(diego.attributes.finishing, 13);
  assert.equal(diego.transferValue, 3_200_000);

  // Evaluate imported targets even with empty squadPlayers (pre-.fm save workflow)
  const emptyAudit = buildSquadTransferAudit([], '01/07/2026');
  const evaluatedWithoutSave = evaluateInGameShortlist({
    shortlistTargets: merged,
    squadPlayers: [],
    audit: emptyAudit,
  });
  assert.equal(evaluatedWithoutSave.items.length, 3);
});

test('R305: useFmFileIngest routes scouting exports to recruitment_shortlist without touching managed squad', async () => {
  let bulkMergeCalls = 0;
  let exportMetadataCalls = 0;
  const importedBatches: RecruitmentTarget[][] = [];

  const options: FmFileIngestOptions = {
    cancelDecodeRef: { current: null },
    decodeTarget: 'local',
    dispatchToAnalyst: async () => ({ status: 'completed' }),
    exportDestination: 'recruitment_shortlist',
    fastSync: false,
    importScope: 'club_and_division',
    isDeviceOnline: true,
    getMessageInput: () => '',
    onBulkMergePlayers: () => {
      bulkMergeCalls += 1;
      return {
        updatedSquad: [],
        matchedCount: 0,
        addedCount: 0,
        replacedCount: 0,
        mode: 'merge',
        changedPlayers: [],
      };
    },
    onApplyExportMetadata: () => {
      exportMetadataCalls += 1;
    },
    onImportScoutingTargets: (targets) => {
      importedBatches.push(targets);
    },
    setAttachedFmFiles: () => {},
    setCacheHitNotice: () => {},
    setChatError: () => {},
    setChatFallbackNotice: () => {},
    setClubCoreReadyDuringDecode: () => {},
    setExtractionWarnings: () => {},
    setFmDecodeStage: () => {},
    setLastStepTimingsMs: () => {},
    setOfflineServerRouteFile: () => {},
    setUploadedImages: () => {},
    uploadControlRef: { current: null },
  };

  const ingest = useFmFileIngest(options);
  const rtfContent = `| Name | Pos | Club | Age | Wage | Pas | Vis | Pac |\n| --- | --- | --- | --- | --- | --- | --- | --- |\n| Nico Paz | AM (C) | Como | 21 | £12,000 p/w | 16 | 16 | 14 |`;
  const file = new File([rtfContent], 'scouting_amc.rtf', { type: 'text/plain' });

  await ingest([file]);

  assert.equal(bulkMergeCalls, 0);
  assert.equal(exportMetadataCalls, 0);
  assert.equal(importedBatches.length, 1);
  assert.equal(importedBatches[0].length, 1);
  assert.equal(importedBatches[0][0].name, 'Nico Paz');
  assert.equal(importedBatches[0][0].shortlistOrigin, 'scouting_view_import');
});

test('R305: ShortlistView renders Import Scouting View, Filters toggle, expanded ShortlistFilterDrawer with zero nested interactive elements and zero squad cross-imports', () => {
  const drawerSource = fs.readFileSync(
    path.resolve('src/components/recruitment/ShortlistFilterDrawer.tsx'),
    'utf8',
  );
  assert.equal(drawerSource.includes('../squad/'), false);

  const summary = buildAdviceItems([
    makeTarget({ uid: 201, name: 'Elena Vance', primaryPosition: 'M (C)' }),
  ]);

  const html = renderToStaticMarkup(
    React.createElement(CurrencyProvider, {
      currencySymbol: '£',
      children: React.createElement(ShortlistView, {
        shortlistAudit: summary,
        trackedTargets: [],
        initialFiltersOpen: true,
        onImportScoutingTargets: () => {},
        handleAskAnalystCompareShortlist: () => {},
        handleOpenTargetCard: () => {},
        setCompareTarget: () => {},
        handleToggleTrack: () => {},
        handleToggleCompareTray: () => {},
        compareTrayTargets: [],
      }),
    }),
  );

  assert.match(html, /Import Scouting View/);
  assert.match(html, /Filters/);
  assert.match(html, /shortlist-filter-drawer/);
  assert.match(html, /Saved Presets/);
  assert.match(html, /Est\. Fee/);
  assert.match(html, /In-Possession Role/);
  assert.match(html, /Out-of-Possession Role/);
  assert.match(html, /Add Attribute/);
  assert.match(html, /Height \(cm\)/);
  assert.match(html, /Release Clause/);
  assert.match(html, /Preferred Foot/);
  assert.match(html, /Nationality/);
  assert.match(html, /Has Release Clause/);

  // Verify zero nested interactive elements (<button> inside <button>)
  const buttonOpenMatches = html.match(/<button\b/g)?.length ?? 0;
  const buttonCloseMatches = html.match(/<\/button>/g)?.length ?? 0;
  assert.equal(buttonOpenMatches, buttonCloseMatches);
  assert.equal(/<button\b[^>]*>(?:(?!<\/button>).)*<button\b/s.test(html), false);
});

test('R369: shortlistFilterEngine filters by preferredFoot, heightCm, nationality, releaseClause, hasReleaseClause, and nationality search while excluding unset fields only when active', () => {
  const leftWingback = makeTarget({
    uid: 301,
    name: 'Matheus Cunha Silva',
    primaryPosition: 'D/WB (L)',
    nationality: 'Brazil',
    preferredFoot: 'Left',
    heightCm: 181,
    contractDetails: {
      promisedPlayingTime: '',
      optionalExtensionYears: 0,
      bonuses: {},
      loanWageContributionPct: null,
      releaseClauses: [
        { type: 'Minimum Fee Release Clause', amount: 6_500_000 },
        { type: 'Relegation Release Clause', amount: 4_000_000 },
      ],
    },
  });
  const tallRightCb = makeTarget({
    uid: 302,
    name: 'Lukas Lindner',
    primaryPosition: 'D (C)',
    nationality: 'Austria',
    preferredFoot: 'Right',
    heightCm: 194,
    contractDetails: {
      promisedPlayingTime: '',
      optionalExtensionYears: 0,
      bonuses: {},
      loanWageContributionPct: null,
      releaseClauses: [{ type: 'Minimum Fee Release Clause', amount: 18_000_000 }],
    },
  });
  const eitherFootNoClause = makeTarget({
    uid: 303,
    name: 'Sander Bakker',
    primaryPosition: 'D/WB (L)',
    nationality: 'Netherlands',
    preferredFoot: 'Either',
    heightCm: 179,
    contractDetails: null,
  });
  const sparseTarget = makeTarget({
    uid: -304,
    name: 'Unknown Scouted Target',
    primaryPosition: 'D/WB (L)',
    shortlistOrigin: 'scouting_view_import',
    nationality: '',
    preferredFoot: null,
    heightCm: null,
    contractDetails: null,
  });

  const summary = buildAdviceItems([leftWingback, tallRightCb, eitherFootNoClause, sparseTarget]);
  const wbItem = summary.items.find((i) => i.target.uid === 301)!;
  const cbItem = summary.items.find((i) => i.target.uid === 302)!;
  const eitherItem = summary.items.find((i) => i.target.uid === 303)!;
  const sparseItem = summary.items.find((i) => i.target.uid === -304)!;

  // Pure field readers never invent defaults for missing fields
  assert.equal(readShortlistPreferredFoot(wbItem), 'Left');
  assert.equal(readShortlistPreferredFoot(sparseItem), null);
  assert.equal(readShortlistHeightCm(wbItem), 181);
  assert.equal(readShortlistHeightCm(sparseItem), null);
  assert.equal(readShortlistNationality(wbItem), 'Brazil');
  assert.equal(readShortlistNationality(sparseItem), null);
  assert.equal(readShortlistReleaseClause(wbItem), 4_000_000);
  assert.equal(readShortlistReleaseClause(eitherItem), null);
  assert.equal(readShortlistReleaseClause(sparseItem), null);

  // Nationality is included in buildShortlistSearchHaystack
  assert.ok(buildShortlistSearchHaystack(wbItem).includes('brazil'));
  assert.equal(matchesShortlistSearch(wbItem, 'Brazil'), true);
  assert.equal(matchesShortlistSearch(cbItem, 'Austria'), true);
  assert.equal(matchesShortlistSearch(sparseItem, 'Brazil'), false);

  // When filters are inactive, sparse target with unset fields is NOT excluded
  assert.equal(matchesShortlistAdvancedFilters(sparseItem, EMPTY_SHORTLIST_ADVANCED_FILTERS), true);
  assert.equal(countActiveShortlistAdvancedFilters(EMPTY_SHORTLIST_ADVANCED_FILTERS), 0);

  // Preferred Foot filter excludes unset and non-matching targets
  const footFilter: ShortlistAdvancedFilters = {
    ...EMPTY_SHORTLIST_ADVANCED_FILTERS,
    preferredFoot: 'Left',
  };
  assert.equal(countActiveShortlistAdvancedFilters(footFilter), 1);
  assert.deepEqual(
    summary.items
      .filter((i) => matchesShortlistAdvancedFilters(i, footFilter))
      .map((i) => i.target.name),
    ['Matheus Cunha Silva'],
  );

  // Height range filter excludes unset and out-of-range targets
  const heightFilter: ShortlistAdvancedFilters = {
    ...EMPTY_SHORTLIST_ADVANCED_FILTERS,
    ranges: {
      ...EMPTY_SHORTLIST_ADVANCED_FILTERS.ranges,
      heightCm: { min: 185, max: 200 },
    },
  };
  assert.equal(countActiveShortlistAdvancedFilters(heightFilter), 1);
  assert.deepEqual(
    summary.items
      .filter((i) => matchesShortlistAdvancedFilters(i, heightFilter))
      .map((i) => i.target.name),
    ['Lukas Lindner'],
  );

  // Nationality filter (case-insensitive substring) excludes unset targets
  const nationFilter: ShortlistAdvancedFilters = {
    ...EMPTY_SHORTLIST_ADVANCED_FILTERS,
    nationality: 'nether',
  };
  assert.equal(countActiveShortlistAdvancedFilters(nationFilter), 1);
  assert.deepEqual(
    summary.items
      .filter((i) => matchesShortlistAdvancedFilters(i, nationFilter))
      .map((i) => i.target.name),
    ['Sander Bakker'],
  );

  // Release clause toggle and range filters
  const hasClauseFilter: ShortlistAdvancedFilters = {
    ...EMPTY_SHORTLIST_ADVANCED_FILTERS,
    hasReleaseClause: true,
  };
  assert.equal(countActiveShortlistAdvancedFilters(hasClauseFilter), 1);
  assert.deepEqual(
    summary.items
      .filter((i) => matchesShortlistAdvancedFilters(i, hasClauseFilter))
      .map((i) => i.target.name)
      .sort(),
    ['Lukas Lindner', 'Matheus Cunha Silva'],
  );

  const clauseMaxFilter: ShortlistAdvancedFilters = {
    ...EMPTY_SHORTLIST_ADVANCED_FILTERS,
    ranges: {
      ...EMPTY_SHORTLIST_ADVANCED_FILTERS.ranges,
      releaseClause: { min: null, max: 10_000_000 },
    },
  };
  assert.equal(countActiveShortlistAdvancedFilters(clauseMaxFilter), 1);
  assert.deepEqual(
    summary.items
      .filter((i) => matchesShortlistAdvancedFilters(i, clauseMaxFilter))
      .map((i) => i.target.name),
    ['Matheus Cunha Silva'],
  );

  // Near misses surface Either-footed target when filtering for Left foot with clear_preferred_foot relax action
  const nearMisses = findShortlistNearMisses({
    allItems: [wbItem, eitherItem],
    matchedItems: [wbItem],
    tierFilter: 'ALL',
    posFilter: 'ALL',
    search: '',
    trackedTargets: [],
    advancedFilters: footFilter,
    limit: 3,
  });
  assert.equal(nearMisses.length, 1);
  assert.equal(nearMisses[0].item.target.name, 'Sander Bakker');
  assert.equal(nearMisses[0].relaxAction?.kind, 'clear_preferred_foot');

  // Custom squad player filtering respects foot, height, nationality, and release clause
  const customLeftPlayer = makePlayer({
    id: 'custom-lb',
    position: 'D (L)',
    nation: 'Portugal',
    preferredFoot: 'Left',
    heightCm: 180,
    contractDetails: {
      promisedPlayingTime: '',
      optionalExtensionYears: 0,
      bonuses: {},
      loanWageContributionPct: null,
      releaseClauses: [{ type: 'Minimum Fee Release Clause', amount: 5_000_000 }],
    },
  });
  const combinedFilter: ShortlistAdvancedFilters = {
    ...EMPTY_SHORTLIST_ADVANCED_FILTERS,
    ranges: {
      ...EMPTY_SHORTLIST_ADVANCED_FILTERS.ranges,
      heightCm: { min: 175, max: 185 },
      releaseClause: { min: null, max: 8_000_000 },
    },
    preferredFoot: 'Left',
    nationality: 'port',
    hasReleaseClause: true,
  };
  assert.equal(countActiveShortlistAdvancedFilters(combinedFilter), 5);
  assert.equal(
    matchesCustomPlayerFilters(customLeftPlayer, {
      posFilter: 'LB',
      search: '',
      advancedFilters: combinedFilter,
    }),
    true,
  );
  assert.equal(
    matchesCustomPlayerFilters(
      makePlayer({ id: 'custom-missing', position: 'D (L)', nation: '' }),
      {
        posFilter: 'LB',
        search: '',
        advancedFilters: combinedFilter,
      },
    ),
    false,
  );
});

test('R369: shortlistFilterPresets and companionStores migrate legacy presets cleanly and preserve new foot/height/nationality/clause fields', () => {
  const storage = makeMemoryStorage();
  // Legacy preset JSON without heightCm, releaseClause, preferredFoot, nationality, hasReleaseClause
  storage.setItem(
    SHORTLIST_FILTER_PRESETS_STORAGE_KEY,
    JSON.stringify([
      {
        id: 'legacy-1',
        name: 'Legacy U23',
        tierFilter: 'ACTIONABLE',
        posFilter: 'CM',
        ranges: {
          age: { min: 18, max: 23 },
          wage: { min: null, max: 10_000 },
          fee: { min: null, max: 5_000_000 },
          expiryMonths: { min: null, max: 12 },
        },
        ipRole: 'Deep-Lying Playmaker',
        oopRole: 'ALL',
        roleMatchMode: 'fit',
        roleFitMinPct: 75,
        attributeRules: [],
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ]),
  );

  const migrated = loadShortlistFilterPresets(storage);
  assert.equal(migrated.length, 1);
  assert.equal(migrated[0].preferredFoot, 'ALL');
  assert.equal(migrated[0].nationality, '');
  assert.equal(migrated[0].hasReleaseClause, false);
  assert.deepEqual(migrated[0].ranges.heightCm, { min: null, max: null });
  assert.deepEqual(migrated[0].ranges.releaseClause, { min: null, max: null });

  // Create and round-trip a preset with all new R369 fields
  const created = createShortlistFilterPreset(migrated, {
    name: 'Left-Footed Wingbacks <= 10M Clause',
    posFilter: 'LB',
    ranges: {
      age: { min: null, max: 25 },
      wage: { min: null, max: null },
      fee: { min: null, max: null },
      expiryMonths: { min: null, max: null },
      heightCm: { min: 175, max: 190 },
      releaseClause: { min: null, max: 10_000_000 },
    },
    preferredFoot: 'Left',
    nationality: 'Brazil',
    hasReleaseClause: true,
    ipRole: 'Wing-Back',
    oopRole: 'ALL',
    roleMatchMode: 'fit',
    roleFitMinPct: 75,
    attributeRules: [],
  });
  saveShortlistFilterPresets(created.next, storage);
  const reloaded = loadShortlistFilterPresets(storage);
  assert.equal(reloaded.length, 2);
  assert.equal(reloaded[1].preferredFoot, 'Left');
  assert.equal(reloaded[1].nationality, 'Brazil');
  assert.equal(reloaded[1].hasReleaseClause, true);
  assert.deepEqual(reloaded[1].ranges.heightCm, { min: 175, max: 190 });
  assert.deepEqual(reloaded[1].ranges.releaseClause, { min: null, max: 10_000_000 });

  // companionStores v3 backup normalizer preserves new fields and defaults legacy entries
  const normalizedBackup = normalizeCompanionStoresBackup({
    shortlistFilterPresets: [
      {
        id: 'legacy-backup',
        name: 'Legacy Backup Preset',
        ranges: { age: { min: 17, max: 21 } },
        ipRole: 'ALL',
        oopRole: 'ALL',
        roleMatchMode: 'fit',
        roleFitMinPct: 75,
        attributeRules: [],
      },
      reloaded[1],
    ],
  });
  assert.equal(normalizedBackup.shortlistFilterPresets?.length, 2);
  assert.equal(normalizedBackup.shortlistFilterPresets?.[0].preferredFoot, 'ALL');
  assert.equal(normalizedBackup.shortlistFilterPresets?.[0].nationality, '');
  assert.equal(normalizedBackup.shortlistFilterPresets?.[0].hasReleaseClause, false);
  assert.deepEqual(normalizedBackup.shortlistFilterPresets?.[0].ranges.heightCm, {
    min: null,
    max: null,
  });
  assert.equal(normalizedBackup.shortlistFilterPresets?.[1].preferredFoot, 'Left');
  assert.equal(normalizedBackup.shortlistFilterPresets?.[1].nationality, 'Brazil');
  assert.equal(normalizedBackup.shortlistFilterPresets?.[1].hasReleaseClause, true);
  assert.equal(normalizedBackup.shortlistFilterPresets?.[1].ranges.releaseClause?.max, 10_000_000);
});

test('R369: ShortlistView renders tactic-slot drilldown banner with IP/OOP roles and zero raw CA/PA', () => {
  const summary = buildAdviceItems([
    makeTarget({
      uid: 401,
      name: 'Diogo Costa Silva',
      primaryPosition: 'D/WB (L)',
      preferredFoot: 'Left',
      heightCm: 180,
      nationality: 'Portugal',
    }),
  ]);

  const html = renderToStaticMarkup(
    React.createElement(CurrencyProvider, {
      currencySymbol: '£',
      children: React.createElement(ShortlistView, {
        shortlistAudit: summary,
        trackedTargets: [],
        initialFiltersOpen: true,
        drilldown: {
          tier: 'ALL',
          position: 'LB',
          ipRole: 'Wing-Back',
          oopRole: 'Full-Back',
          slotLabel: 'LB',
          requestId: 1,
        },
        handleAskAnalystCompareShortlist: () => {},
        handleOpenTargetCard: () => {},
        setCompareTarget: () => {},
        handleToggleTrack: () => {},
        handleToggleCompareTray: () => {},
        compareTrayTargets: [],
      }),
    }),
  );

  assert.match(html, /Filtered for tactic slot/);
  assert.match(html, /Wing-Back \/ Full-Back/);
  assert.match(html, /Clear Slot Filter/);
  assert.doesNotMatch(html, /\bCA\s*:\s*\d+|\bPA\s*:\s*\d+/);
});
