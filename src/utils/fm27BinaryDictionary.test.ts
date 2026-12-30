import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyDictionaryMerge,
  buildRoleCoreKey,
  buildRoleDictionaryKey,
  CompactBinaryDiffSnapshot,
  computeFmBinaryDiff,
  countDictionaryMappings,
  createSeedFm27BinaryDictionary,
  decodeGovernanceFromDictionary,
  decodePlayerInstructionsFromDictionary,
  decodeRoleFromDictionary,
  decodeTeamInstructionsFromDictionary,
  deleteDictionaryRule,
  exportAnonymizedProbeSummary,
  exportDictionaryJson,
  FM27_DICTIONARY_STORAGE_KEY,
  FM27_PLAYER_INSTRUCTION_CATALOG,
  FM27_TEAM_INSTRUCTION_CATALOG,
  getSlotPositionBucket,
  loadFm27BinaryDictionary,
  normalizeFm27BinaryDictionary,
  normalizePlayerInstructionLabel,
  normalizeTeamInstructionLabel,
  previewDictionaryMerge,
  resetFm27BinaryDictionary,
  saveFm27BinaryDictionary,
  scoreToFm27LetterGrade,
  upsertGovernanceOffsetRule,
  upsertPlayerInstructionMapping,
  upsertRoleDictionaryMapping,
  upsertStyleCodeMapping,
  upsertTeamInstructionMapping,
} from './fm27BinaryDictionary';
import { checkFm27ResponseWarnings, isRetiredFm24Role } from './fm27AccuracyCheck';
import {
  clearTacticRoleOverrides,
  resolveSlotDualPhaseRoles,
  saveTacticRoleOverride,
} from './fm27TacticRoleInference';
import {
  buildClubGovernanceState,
  buildLastMatchTacticBlueprint,
} from './clubGovernanceAndTactics';
import { decodeFm27TeamInstructionsFromBytes } from './fm27NativeBinaryDecoder';
import { FM27_INSTRUCTION_GROUPS } from './tacticalSynergyEngine';
import {
  FM27_CANONICAL_TEAM_INSTRUCTION_GROUPS,
  toSnakeCaseTeamInstructionPhase,
} from './fm27TeamInstructionCatalog';
import type { DecodedFmSavePayload } from './fmSaveHydrator';
import type {
  BinaryForensicsSnapshot,
  DeepTacticRecord,
  TacticSlotAssignment,
} from '../types/fmSave';

// Minimal Node window + localStorage shim so dictionary & override persistence run deterministically
function installMemoryStorage() {
  const store = new Map<string, string>();
  const memoryStorage = {
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    get length() {
      return store.size;
    },
  };
  Object.defineProperty(globalThis, 'localStorage', {
    value: memoryStorage,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'window', {
    value: { localStorage: memoryStorage },
    configurable: true,
    writable: true,
  });
  return memoryStorage;
}

function makeSlot(overrides: Partial<TacticSlotAssignment> = {}): TacticSlotAssignment {
  return {
    slotIndex: 0,
    position: 'MC',
    outOfPossessionPosition: 'MC',
    playerUid: 1001,
    playerName: 'Test Midfielder',
    ipRoleBits: '001101',
    ipTrailBits: '10',
    ipRoleCoreSignature: 'r:001101|t:10',
    ipBinaryFingerprint: 'r:001101|t:10|u:0b.4.1.0.0',
    ipSettingUnits: [
      {
        index: 0,
        headHex: '0b',
        firstBits: 4,
        secondLow: 1,
        secondMid: 0,
        secondHigh: 0,
        signature: '0b.4.1.0.0',
      },
    ],
    oopRoleBits: '010011',
    oopTrailBits: '01',
    oopRoleCoreSignature: 'r:010011|t:01',
    oopBinaryFingerprint: 'r:010011|t:01|u:1c.2.0.1.0',
    oopSettingUnits: [
      {
        index: 0,
        headHex: '1c',
        firstBits: 2,
        secondLow: 0,
        secondMid: 1,
        secondHigh: 0,
        signature: '1c.2.0.1.0',
      },
    ],
    inPossessionRole: null,
    outOfPossessionRole: null,
    inPossessionInstructions: [],
    outOfPossessionInstructions: [],
    ...overrides,
  };
}

function makeTactic(overrides: Partial<DeepTacticRecord> = {}): DeepTacticRecord {
  const tiBytes = new Array<number>(19).fill(0);
  tiBytes[2] = 0x05;
  tiBytes[7] = 0x14; // bit 0x04 + bit 0x10
  return {
    index: 0,
    name: '4-3-3 Press',
    inPossessionFormation: '4-3-3 DM Wide',
    outOfPossessionFormation: '4-4-2 Mid Block',
    mentality: 'Positive',
    styleName: 'Custom Style',
    slots: [makeSlot()],
    teamInstructions: {
      mentality: 'Positive',
      styleCode: 9,
      rawTeamInstructionBytes: tiBytes,
      inPossession: [],
      inTransition: [],
      outOfPossession: [],
    },
    ...overrides,
  };
}

function makeForensics(): BinaryForensicsSnapshot {
  const u8 = new Array<number>(128).fill(0);
  u8[12] = 84; // Board confidence 84% -> A
  u8[13] = 72; // Supporter confidence 72% -> B+
  u8[14] = 88; // Job security 88% -> Untouchable (88%)
  // Manager wage £1,500/wk in u16_le at offset 20 (0x05dc => 0xdc, 0x05)
  u8[20] = 0xdc;
  u8[21] = 0x05;

  return {
    fmBuild: 'FM27 (27.1.0)',
    fmsaveVersion: '0.14.4',
    sections: [
      { name: 'humans', schema: 1, sizeBytes: 42000 },
      { name: 'board_confidence', schema: 2, sizeBytes: 8192 },
    ],
    governanceProbes: [
      {
        id: 'humans_manager_name_0',
        section: 'humans',
        anchorLabel: 'manager_name',
        anchorOffset: 1024,
        windowStart: 1024,
        u8Values: u8,
        bytesHex: u8.map((b) => b.toString(16).padStart(2, '0')).join(''),
        candidateDates: [{ relOffset: 40, dmy: '30/06/2029' }],
      },
    ],
    promiseCandidates: [
      {
        id: 'promises_512',
        section: 'promises',
        anchorOffset: 512,
        playerUid: 1001,
        playerName: 'Test Midfielder',
        dueDateDmy: '30/06/2028',
        typeCode: 7,
        rawHex: '07000000',
      },
    ],
    managerContractProbes: [
      {
        source: 'humans',
        wagePw: 1200,
        expiresDmy: '30/06/2029',
        confidence: 'high',
      },
    ],
  };
}

test('decodes IP/OOP roles decoupled from individual Player Instruction setting units', () => {
  installMemoryStorage();
  const base = resetFm27BinaryDictionary();

  const dict = upsertRoleDictionaryMapping(base, {
    positionCode: 'MC',
    phase: 'ip',
    roleBits: '001101',
    trailBits: '10',
    roleCoreSignature: 'r:001101|t:10',
    roleName: 'Channel Midfielder',
    provenance: 'diff_calibrated',
  });

  // Slot with 1 PI unit
  const slotA = makeSlot();
  const hitA = decodeRoleFromDictionary(dict, {
    positionCode: slotA.position,
    phase: 'ip',
    roleBits: slotA.ipRoleBits,
    trailBits: slotA.ipTrailBits,
    roleCoreSignature: slotA.ipRoleCoreSignature,
  });
  assert.equal(hitA?.roleName, 'Channel Midfielder');

  // Same role bits + trail bits, completely different PI units (must still decode!)
  const slotB = makeSlot({
    ipBinaryFingerprint: 'r:001101|t:10|u:0b.4.1.0.0,ff.9.2.1.0,aa.1.0.0.1',
    ipSettingUnits: [
      {
        index: 0,
        headHex: '0b',
        firstBits: 4,
        secondLow: 1,
        secondMid: 0,
        secondHigh: 0,
        signature: '0b.4.1.0.0',
      },
      {
        index: 1,
        headHex: 'ff',
        firstBits: 9,
        secondLow: 2,
        secondMid: 1,
        secondHigh: 0,
        signature: 'ff.9.2.1.0',
      },
      {
        index: 2,
        headHex: 'aa',
        firstBits: 1,
        secondLow: 0,
        secondMid: 0,
        secondHigh: 1,
        signature: 'aa.1.0.0.1',
      },
    ],
  });
  const hitB = decodeRoleFromDictionary(dict, {
    positionCode: slotB.position,
    phase: 'ip',
    roleBits: slotB.ipRoleBits,
    trailBits: slotB.ipTrailBits,
    roleCoreSignature: slotB.ipRoleCoreSignature,
  });
  assert.equal(hitB?.roleName, 'Channel Midfielder');

  // Different role bits must NOT match
  const slotC = makeSlot({
    ipRoleBits: '111111',
    ipRoleCoreSignature: 'r:111111|t:10',
  });
  assert.equal(
    decodeRoleFromDictionary(dict, {
      positionCode: slotC.position,
      phase: 'ip',
      roleBits: slotC.ipRoleBits,
      trailBits: slotC.ipTrailBits,
      roleCoreSignature: slotC.ipRoleCoreSignature,
    }),
    null,
  );
});

test('auto-learns into binary dictionary on role override save and resolves Tier-1 dictionary_decoded', () => {
  installMemoryStorage();
  resetFm27BinaryDictionary();
  clearTacticRoleOverrides();

  const slot = makeSlot();
  saveTacticRoleOverride({
    tacticKey: '4-3-3_press#0',
    slotIndex: 0,
    phase: 'ip',
    roleName: 'Box-to-Box Playmaker',
    positionCode: 'MC',
    binaryFingerprint: slot.ipBinaryFingerprint,
    roleBits: slot.ipRoleBits,
    trailBits: slot.ipTrailBits,
    roleCoreSignature: slot.ipRoleCoreSignature,
  });
  saveTacticRoleOverride({
    tacticKey: '4-3-3_press#0',
    slotIndex: 0,
    phase: 'oop',
    roleName: 'Pressing Central Midfielder',
    positionCode: 'MC',
    binaryFingerprint: slot.oopBinaryFingerprint,
    roleBits: slot.oopRoleBits,
    trailBits: slot.oopTrailBits,
    roleCoreSignature: slot.oopRoleCoreSignature,
  });

  // Clear per-tactic overrides to prove the dictionary itself learned the decoupled binary IDs
  clearTacticRoleOverrides();

  const resolved = resolveSlotDualPhaseRoles({
    slot: makeSlot({
      ipSettingUnits: [
        {
          index: 0,
          headHex: '99',
          firstBits: 1,
          secondLow: 1,
          secondMid: 1,
          secondHigh: 1,
          signature: '99.1.1.1.1',
        },
      ],
    }),
    slotIndex: 0,
    player: null,
    styleName: 'Custom Style',
    mentality: 'Positive',
    tacticKey: 'different_tactic#1',
    overrides: { bySlot: {}, byFingerprint: {} },
  });

  assert.equal(resolved.ipRole, 'Box-to-Box Playmaker');
  assert.equal(resolved.ipSource, 'dictionary_decoded');
  assert.equal(resolved.oopRole, 'Pressing Central Midfielder');
  assert.equal(resolved.oopSource, 'dictionary_decoded');
});

test('decodes 19-byte Team Instructions (exact + bitmask), styleCode, and TacticSettingUnit PIs into LastMatchTacticBlueprint', () => {
  installMemoryStorage();
  let dict = resetFm27BinaryDictionary();

  dict = upsertTeamInstructionMapping(dict, {
    byteIndex: 2,
    matchType: 'exact_value',
    matchValue: 0x05,
    phase: 'in_possession',
    category: 'Passing Directness',
    label: 'Shorter Passing',
    provenance: 'diff_calibrated',
  });
  dict = upsertTeamInstructionMapping(dict, {
    byteIndex: 7,
    matchType: 'bitmask',
    matchValue: 0x04,
    phase: 'in_transition',
    category: 'When Possession Is Lost',
    label: 'Counter-Press',
    provenance: 'diff_calibrated',
  });
  dict = upsertTeamInstructionMapping(dict, {
    byteIndex: 7,
    matchType: 'bitmask',
    matchValue: 0x10,
    phase: 'out_of_possession',
    category: 'Pressing Intensity',
    label: 'Trigger Press Much More Often',
    provenance: 'diff_calibrated',
  });
  dict = upsertStyleCodeMapping(dict, 9, 'Gegenpress', 'diff_calibrated');
  dict = upsertPlayerInstructionMapping(dict, {
    phase: 'ip',
    unitSignature: '0b.4.1.0.0',
    label: 'Take More Risks',
    provenance: 'diff_calibrated',
  });
  dict = upsertPlayerInstructionMapping(dict, {
    phase: 'oop',
    unitSignature: '1c.2.0.1.0',
    label: 'Tackle Harder',
    provenance: 'diff_calibrated',
  });

  const reloaded = loadFm27BinaryDictionary();
  const tactic = makeTactic();

  const tiDecoded = decodeTeamInstructionsFromDictionary(reloaded, {
    rawBytes: tactic.teamInstructions?.rawTeamInstructionBytes,
    styleCode: tactic.teamInstructions?.styleCode,
  });
  assert.equal(tiDecoded.styleName, 'Gegenpress');
  assert.ok(tiDecoded.inPossession.some((s) => s.includes('Shorter Passing')));
  assert.ok(tiDecoded.inTransition.some((s) => s.includes('Counter-Press')));
  assert.ok(tiDecoded.outOfPossession.some((s) => s.includes('Trigger Press Much More Often')));

  const ipPi = decodePlayerInstructionsFromDictionary(
    reloaded,
    tactic.slots?.[0]?.ipSettingUnits,
    'ip',
  );
  const oopPi = decodePlayerInstructionsFromDictionary(
    reloaded,
    tactic.slots?.[0]?.oopSettingUnits,
    'oop',
  );
  assert.ok(ipPi.decodedLabels.includes('Take More Risks'));
  assert.ok(oopPi.decodedLabels.includes('Tackle Harder'));

  const payload = {
    meta: { clubName: 'Test FC', gameDateDmy: '15/09/2027' },
    tactics: [tactic],
    playedMatches: [],
  } as unknown as DecodedFmSavePayload;

  const blueprint = buildLastMatchTacticBlueprint(payload, []);
  assert.ok(blueprint);
  assert.equal(blueprint.styleName, 'Gegenpress');
  assert.ok(blueprint.teamInstructions.inPossession.some((s) => s.includes('Shorter Passing')));
  assert.ok(blueprint.teamInstructions.inTransition.some((s) => s.includes('Counter-Press')));
  assert.ok(
    blueprint.teamInstructions.outOfPossession.some((s) =>
      s.includes('Trigger Press Much More Often'),
    ),
  );
  assert.ok(blueprint.starters[0].inPossessionInstructions?.includes('Take More Risks'));
  assert.ok(blueprint.starters[0].outOfPossessionInstructions?.includes('Tackle Harder'));
});

test('decodes governance offset rules & manager contract probes inside buildClubGovernanceState', () => {
  installMemoryStorage();
  let dict = resetFm27BinaryDictionary();

  dict = upsertGovernanceOffsetRule(dict, {
    targetField: 'board_confidence',
    section: 'humans',
    anchorLabel: 'manager_name',
    relOffset: 12,
    encoding: 'u8_percent_0_100',
    provenance: 'diff_calibrated',
  });
  dict = upsertGovernanceOffsetRule(dict, {
    targetField: 'supporter_confidence',
    section: 'humans',
    anchorLabel: 'manager_name',
    relOffset: 13,
    encoding: 'u8_percent_0_100',
    provenance: 'diff_calibrated',
  });
  dict = upsertGovernanceOffsetRule(dict, {
    targetField: 'job_security',
    section: 'humans',
    anchorLabel: 'manager_name',
    relOffset: 14,
    encoding: 'u8_percent_0_100',
    provenance: 'diff_calibrated',
  });
  dict = upsertGovernanceOffsetRule(dict, {
    targetField: 'manager_wage_pw',
    section: 'humans',
    anchorLabel: 'manager_name',
    relOffset: 20,
    encoding: 'u16_le',
    provenance: 'diff_calibrated',
  });

  const forensics = makeForensics();
  const reloaded = loadFm27BinaryDictionary();
  const directGov = decodeGovernanceFromDictionary(reloaded, forensics);
  assert.equal(directGov.boardConfidence?.grade, 'A');
  assert.equal(directGov.supporterConfidence?.grade, 'B+');
  assert.equal(directGov.jobSecurity, 'Untouchable (88%)');
  assert.equal(directGov.managerWagePw, 1500);

  const payload = {
    meta: { clubName: 'Test FC', managerName: 'Alex Manager', gameDateDmy: '15/09/2027' },
    playedMatches: [],
    staff: [],
    binaryForensics: forensics,
  } as unknown as DecodedFmSavePayload;

  const govState = buildClubGovernanceState(payload, []);
  assert.equal(govState.boardConfidence.available, true);
  assert.equal(govState.boardConfidence.grade, 'A');
  assert.equal(govState.supporterConfidence.available, true);
  assert.equal(govState.supporterConfidence.grade, 'B+');
  assert.equal(govState.managerContract.available, true);
  assert.equal(govState.managerContract.wagePw, 1500);
  assert.equal(govState.managerContract.expires, '30/06/2029');
  assert.equal(govState.managerContract.jobSecurity, 'Untouchable (88%)');
  assert.equal(govState.clubPromises.length, 1);
  assert.equal(govState.clubPromises[0].targetName, 'Test Midfielder');
});

test('isolates pure PI toggles, role changes, TI byte XORs, governance byte deltas, and promise deltas in computeFmBinaryDiff', () => {
  const tacticA = makeTactic({
    slots: [
      makeSlot({ slotIndex: 0, position: 'MC' }),
      makeSlot({
        slotIndex: 1,
        position: 'STC',
        outOfPossessionPosition: 'STC',
        playerName: 'Striker One',
        ipRoleBits: '101010',
        ipTrailBits: '00',
        ipRoleCoreSignature: 'r:101010|t:00',
        ipSettingUnits: [],
      }),
    ],
  });

  const bytesB = [...(tacticA.teamInstructions?.rawTeamInstructionBytes || [])];
  bytesB[4] = 0x08; // toggled single bit
  const tacticB = makeTactic({
    teamInstructions: {
      ...tacticA.teamInstructions!,
      styleCode: 12,
      rawTeamInstructionBytes: bytesB,
    },
    slots: [
      // Slot 0: SAME role bits, added 1 PI unit -> pure PI toggle
      makeSlot({
        slotIndex: 0,
        position: 'MC',
        ipSettingUnits: [
          {
            index: 0,
            headHex: '0b',
            firstBits: 4,
            secondLow: 1,
            secondMid: 0,
            secondHigh: 0,
            signature: '0b.4.1.0.0',
          },
          {
            index: 1,
            headHex: '2a',
            firstBits: 7,
            secondLow: 1,
            secondMid: 1,
            secondHigh: 0,
            signature: '2a.7.1.1.0',
          },
        ],
      }),
      // Slot 1: CHANGED role bits -> role change
      makeSlot({
        slotIndex: 1,
        position: 'STC',
        outOfPossessionPosition: 'STC',
        playerName: 'Striker One',
        ipRoleBits: '110011',
        ipTrailBits: '01',
        ipRoleCoreSignature: 'r:110011|t:01',
        ipSettingUnits: [],
      }),
    ],
  });

  const forensicsA = makeForensics();
  const forensicsB = makeForensics();
  forensicsB.governanceProbes[0].u8Values = [...forensicsA.governanceProbes[0].u8Values];
  forensicsB.governanceProbes[0].u8Values[12] = 78; // -6 change -> plausible rating candidate
  forensicsB.promiseCandidates = [
    {
      id: 'promises_640',
      section: 'promises',
      anchorOffset: 640,
      playerUid: 2002,
      playerName: 'New Promise Player',
      dueDateDmy: '30/06/2029',
      typeCode: 11,
      rawHex: '0b000000',
    },
  ];

  const snapA: CompactBinaryDiffSnapshot = {
    label: 'Before.fm',
    inGameDate: '10/09/2027',
    tactics: [tacticA],
    binaryForensics: forensicsA,
  };
  const snapB: CompactBinaryDiffSnapshot = {
    label: 'After.fm',
    inGameDate: '15/09/2027',
    tactics: [tacticB],
    binaryForensics: forensicsB,
  };

  const diff = computeFmBinaryDiff(snapA, snapB);
  assert.equal(diff.styleCodeChanges.length, 1);
  assert.equal(diff.styleCodeChanges[0].beforeCode, 9);
  assert.equal(diff.styleCodeChanges[0].afterCode, 12);

  assert.equal(diff.teamInstructionByteDiffs.length, 1);
  assert.equal(diff.teamInstructionByteDiffs[0].byteIndex, 4);
  assert.equal(diff.teamInstructionByteDiffs[0].xorMask, 0x08);

  assert.equal(diff.roleBitDiffs.length, 1);
  assert.equal(diff.roleBitDiffs[0].slotIndex, 1);
  assert.equal(diff.roleBitDiffs[0].afterRoleBits, '110011');

  const purePi = diff.settingUnitDiffs.filter((u) => !u.roleBitsChanged);
  assert.equal(purePi.length, 1);
  assert.equal(purePi[0].unit.signature, '2a.7.1.1.0');
  assert.equal(purePi[0].change, 'added');

  assert.equal(diff.governanceByteDiffs.length, 1);
  assert.equal(diff.governanceByteDiffs[0].relOffset, 12);
  assert.equal(diff.governanceByteDiffs[0].delta, -6);
  assert.equal(diff.governanceByteDiffs[0].plausibleRatingCandidate, true);

  assert.equal(diff.newPromiseCandidates.length, 1);
  assert.equal(diff.newPromiseCandidates[0].playerUid, 2002);
  assert.equal(diff.resolvedPromiseCandidates.length, 1);
  assert.equal(diff.resolvedPromiseCandidates[0].playerUid, 1001);
});

test('supports shareable JSON export, conflict-safe merge preview/apply, rule deletion, and privacy-safe anonymized probe export', () => {
  installMemoryStorage();
  const base = resetFm27BinaryDictionary();

  const localDict = upsertRoleDictionaryMapping(base, {
    positionCode: 'MC',
    phase: 'ip',
    roleBits: '001101',
    trailBits: '10',
    roleCoreSignature: 'r:001101|t:10',
    roleName: 'Channel Midfielder',
    provenance: 'user_confirmed',
  });

  // Build an incoming community JSON with 1 conflicting role + 1 new role + 1 new TI
  const incomingObj = JSON.parse(exportDictionaryJson(localDict));
  const existingRoleKey = Object.keys(incomingObj.roleMappings)[0];
  incomingObj.roleMappings[existingRoleKey].roleName = 'Central Midfielder';
  incomingObj.roleMappings['STC::ip::r:110011|t:01'] = {
    key: 'STC::ip::r:110011|t:01',
    positionBucket: 'STC',
    phase: 'ip',
    roleBits: '110011',
    trailBits: '01',
    roleCoreSignature: 'r:110011|t:01',
    roleName: 'Channel Forward',
    provenance: 'diff_calibrated',
    updatedAtIso: new Date().toISOString(),
  };
  incomingObj.teamInstructionMappings['ti_2_5'] = {
    key: 'ti_2_5',
    byteIndex: 2,
    matchType: 'exact_value',
    matchValue: 5,
    phase: 'in_possession',
    category: 'Passing Directness',
    label: 'Shorter Passing',
    provenance: 'diff_calibrated',
    updatedAtIso: new Date().toISOString(),
  };

  const preview = previewDictionaryMerge(localDict, JSON.stringify(incomingObj));
  assert.equal(preview.valid, true);
  assert.equal(preview.stats.newRoles, 1);
  assert.equal(preview.stats.newTeamInstructions, 1);
  assert.equal(preview.stats.conflicts, 1);

  // Merge keeping local on conflict
  const mergedKeepLocal = applyDictionaryMerge(localDict, preview.incoming!, false);
  assert.equal(mergedKeepLocal.roleMappings[existingRoleKey].roleName, 'Channel Midfielder');
  assert.equal(mergedKeepLocal.roleMappings['STC::ip::r:110011|t:01'].roleName, 'Channel Forward');
  assert.equal(countDictionaryMappings(mergedKeepLocal).total, 3);

  // Merge overwriting conflicts
  const mergedOverwrite = applyDictionaryMerge(localDict, preview.incoming!, true);
  assert.equal(mergedOverwrite.roleMappings[existingRoleKey].roleName, 'Central Midfielder');

  // Delete rule
  const afterDelete = deleteDictionaryRule(mergedKeepLocal, 'teamInstructionMappings', 'ti_2_5');
  assert.equal(afterDelete.teamInstructionMappings['ti_2_5'], undefined);

  // Privacy-safe Anonymized Probe Export (must strip player/manager/club names and never contain CA/PA)
  const probeJson = exportAnonymizedProbeSummary({
    fmBuild: 'FM27 (27.1.0)',
    fmsaveVersion: '0.14.4',
    tactics: [makeTactic()],
    binaryForensics: makeForensics(),
  });
  assert.ok(!probeJson.includes('Test Midfielder'));
  assert.ok(!probeJson.includes('Alex Manager'));
  assert.ok(!probeJson.includes('currentAbility'));
  assert.ok(!probeJson.includes('potentialAbility'));
  const parsedProbe = JSON.parse(probeJson);
  assert.equal(parsedProbe.probeFormatVersion, 1);
  assert.equal(parsedProbe.tactics[0].slots[0].ipRoleBits, '001101');
  assert.equal(parsedProbe.governanceProbes.length, 1);
  assert.equal(parsedProbe.promiseCandidateCount, 1);
});

test('getSlotPositionBucket covers all 10 buckets, SW, side-specific codes, and null/undefined/unknown fallbacks', () => {
  assert.equal(getSlotPositionBucket('GK'), 'GK');
  assert.equal(getSlotPositionBucket('DC'), 'DC');
  assert.equal(getSlotPositionBucket('DCR'), 'DC');
  assert.equal(getSlotPositionBucket('DCL'), 'DC');
  assert.equal(getSlotPositionBucket('SW'), 'DC');
  assert.equal(getSlotPositionBucket('DR'), 'FB');
  assert.equal(getSlotPositionBucket('DL'), 'FB');
  assert.equal(getSlotPositionBucket('WBR'), 'WB');
  assert.equal(getSlotPositionBucket('WBL'), 'WB');
  assert.equal(getSlotPositionBucket('DM'), 'DM');
  assert.equal(getSlotPositionBucket('DMR'), 'DM');
  assert.equal(getSlotPositionBucket('DML'), 'DM');
  assert.equal(getSlotPositionBucket('MC'), 'MC');
  assert.equal(getSlotPositionBucket('MCR'), 'MC');
  assert.equal(getSlotPositionBucket('MCL'), 'MC');
  assert.equal(getSlotPositionBucket('MR'), 'WM');
  assert.equal(getSlotPositionBucket('ML'), 'WM');
  assert.equal(getSlotPositionBucket('AMR'), 'W');
  assert.equal(getSlotPositionBucket('AML'), 'W');
  assert.equal(getSlotPositionBucket('AMC'), 'AMC');
  assert.equal(getSlotPositionBucket('AMCR'), 'AMC');
  assert.equal(getSlotPositionBucket('AMCL'), 'AMC');
  assert.equal(getSlotPositionBucket('ST'), 'ST');
  assert.equal(getSlotPositionBucket('STC'), 'ST');
  assert.equal(getSlotPositionBucket('STCR'), 'ST');
  assert.equal(getSlotPositionBucket('STCL'), 'ST');
  assert.equal(getSlotPositionBucket(null), 'MC');
  assert.equal(getSlotPositionBucket(undefined), 'MC');
  assert.equal(getSlotPositionBucket(''), 'MC');
  assert.equal(getSlotPositionBucket('UNKNOWN'), 'MC');
});

test('R459: normalizeFm27BinaryDictionary, previewDictionaryMerge, and applyDictionaryMerge filter malformed entries consistently', () => {
  installMemoryStorage();
  const base = resetFm27BinaryDictionary();

  const malformedPayload = {
    schemaVersion: 1,
    fmBuild: '27.2.1',
    updatedAtIso: '2027-03-01T10:00:00.000Z',
    roleMappings: {
      'MC::ip::r:valid': {
        key: 'MC::ip::r:valid',
        positionBucket: 'MC',
        phase: 'ip',
        roleBits: '001101',
        trailBits: '10',
        roleCoreSignature: 'r:001101|t:10',
        roleName: 'Channel Midfielder',
        provenance: 'diff_calibrated',
        updatedAtIso: '2027-03-01T10:00:00.000Z',
      },
      'MC::ip::r:missing-role': {
        key: 'MC::ip::r:missing-role',
        roleName: '   ',
      },
      'MC::ip::r:missing-key': {
        key: '',
        roleName: 'Ghost Role',
      },
      'MC::ip::r:garbage': { foo: 'bar' },
    },
    teamInstructionMappings: {
      ti_2_5: {
        key: 'ti_2_5',
        byteIndex: 2,
        matchType: 'exact_value',
        matchValue: 5,
        phase: 'in_possession',
        category: 'Passing Directness',
        label: 'Shorter Passing',
        provenance: 'diff_calibrated',
        updatedAtIso: '2027-03-01T10:00:00.000Z',
      },
      ti_bad_idx: {
        key: 'ti_bad_idx',
        byteIndex: 99,
        matchType: 'exact_value',
        matchValue: 1,
        phase: 'in_possession',
        category: 'Tempo',
        label: 'Invalid Byte',
      },
      ti_missing_label: {
        key: 'ti_missing_label',
        byteIndex: 3,
        matchType: 'exact_value',
        matchValue: 1,
        label: '  ',
      },
    },
    styleCodeMappings: {
      '9': { styleCode: 9, styleName: 'Gegenpress' },
      bad: { styleCode: 'not-a-number', styleName: 'Broken' },
      blank: { styleCode: 10, styleName: '' },
    },
    playerInstructionMappings: {
      'ip::0b.4.1.0.0': { key: 'ip::0b.4.1.0.0', label: 'Take More Risks' },
      'ip::bad': { key: 'ip::bad', label: '' },
    },
    governanceOffsetRules: {
      'gov-ok': {
        id: 'gov-ok',
        targetField: 'board_confidence',
        section: 'humans',
        anchorLabel: 'manager_name',
        relOffset: 12,
        encoding: 'u8_percent_0_100',
      },
      'gov-neg': {
        id: 'gov-neg',
        section: 'humans',
        anchorLabel: 'manager_name',
        relOffset: -1,
      },
      'gov-missing-id': {
        id: '',
        section: 'humans',
        anchorLabel: 'manager_name',
        relOffset: 4,
      },
    },
  };

  const preview = previewDictionaryMerge(base, JSON.stringify(malformedPayload));
  assert.equal(preview.valid, true);
  assert.equal(preview.stats.newRoles, 1);
  assert.equal(preview.stats.newTeamInstructions, 1);
  assert.equal(preview.stats.newStyleCodes, 1);
  assert.equal(preview.stats.newPlayerInstructions, 1);
  assert.equal(preview.stats.newGovernanceRules, 1);
  assert.deepEqual(Object.keys(preview.incoming!.roleMappings), ['MC::ip::r:valid']);
  assert.deepEqual(Object.keys(preview.incoming!.teamInstructionMappings), ['ti_2_5']);
  assert.deepEqual(Object.keys(preview.incoming!.styleCodeMappings), ['9']);
  assert.deepEqual(Object.keys(preview.incoming!.playerInstructionMappings), ['ip::0b.4.1.0.0']);
  assert.deepEqual(Object.keys(preview.incoming!.governanceOffsetRules), ['gov-ok']);

  // Direct applyDictionaryMerge with unnormalized malformed payload must also filter them out
  const merged = applyDictionaryMerge(base, malformedPayload as unknown as typeof base, false);
  assert.deepEqual(Object.keys(merged.roleMappings), ['MC::ip::r:valid']);
  assert.deepEqual(Object.keys(merged.teamInstructionMappings), ['ti_2_5']);
  assert.deepEqual(Object.keys(merged.styleCodeMappings), ['9']);
  assert.deepEqual(Object.keys(merged.playerInstructionMappings), ['ip::0b.4.1.0.0']);
  assert.deepEqual(Object.keys(merged.governanceOffsetRules), ['gov-ok']);

  // Persisted storage reload must match merged output with zero malformed entries
  const reloaded = loadFm27BinaryDictionary();
  assert.deepEqual(Object.keys(reloaded.roleMappings), ['MC::ip::r:valid']);
  assert.equal(countDictionaryMappings(reloaded).total, 5);
});

test('R518: FM27_PLAYER_INSTRUCTION_CATALOG labels are unique, non-retired, and pass FM27 accuracy guardrails', () => {
  const seenAll = new Set<string>();
  for (const phase of ['ip', 'oop'] as const) {
    const labels = FM27_PLAYER_INSTRUCTION_CATALOG[phase];
    assert.ok(labels.length > 0, `Expected non-empty ${phase} player instruction catalog`);
    const seenPhase = new Set<string>();
    for (const label of labels) {
      const normalizedKey = label.trim().toLowerCase();
      assert.equal(
        seenPhase.has(normalizedKey),
        false,
        `Duplicate ${phase} player instruction label: ${label}`,
      );
      assert.equal(
        seenAll.has(normalizedKey),
        false,
        `Cross-phase duplicate player instruction label: ${label}`,
      );
      seenPhase.add(normalizedKey);
      seenAll.add(normalizedKey);
      assert.equal(
        isRetiredFm24Role(label),
        false,
        `Catalog label "${label}" must not trigger isRetiredFm24Role`,
      );
      const labelCheck = checkFm27ResponseWarnings(label);
      assert.equal(labelCheck.passed, true);
      assert.deepEqual(
        labelCheck.warnings,
        [],
        `Catalog label "${label}" must produce zero checkFm27ResponseWarnings`,
      );
      const promptCheck = checkFm27ResponseWarnings(`Slot MC PI[${label}]`);
      assert.equal(promptCheck.passed, true);
      assert.deepEqual(
        promptCheck.warnings,
        [],
        `Prompt line containing "${label}" must produce zero checkFm27ResponseWarnings`,
      );
    }
  }

  assert.equal(FM27_PLAYER_INSTRUCTION_CATALOG.ip.includes('Roam From Position'), false);
  assert.equal(FM27_PLAYER_INSTRUCTION_CATALOG.ip.includes('Pass It Shorter'), false);
  assert.equal(FM27_PLAYER_INSTRUCTION_CATALOG.oop.includes('Close Down More'), false);
  assert.equal(FM27_PLAYER_INSTRUCTION_CATALOG.oop.includes('Close Down Less'), false);
  assert.equal(FM27_PLAYER_INSTRUCTION_CATALOG.ip.includes('Shorter Passing'), true);
  assert.equal(FM27_PLAYER_INSTRUCTION_CATALOG.oop.includes('Trigger Press More Often'), true);
  assert.equal(FM27_PLAYER_INSTRUCTION_CATALOG.oop.includes('Trigger Press Less Often'), true);
});

test('R518: legacy player instruction labels normalize consistently across load, merge, upsert, and decode', () => {
  const storage = installMemoryStorage();
  resetFm27BinaryDictionary();

  // Direct helper checks (case-insensitive + whitespace)
  assert.equal(normalizePlayerInstructionLabel('Pass It Shorter'), 'Shorter Passing');
  assert.equal(normalizePlayerInstructionLabel('  pass it shorter  '), 'Shorter Passing');
  assert.equal(normalizePlayerInstructionLabel('Close Down More'), 'Trigger Press More Often');
  assert.equal(normalizePlayerInstructionLabel('CLOSE DOWN LESS'), 'Trigger Press Less Often');
  assert.equal(normalizePlayerInstructionLabel('Roam From Position'), 'Free Movement (Legacy)');
  assert.equal(normalizePlayerInstructionLabel('roam from position'), 'Free Movement (Legacy)');
  assert.equal(normalizePlayerInstructionLabel('Take More Risks'), 'Take More Risks');
  assert.equal(normalizePlayerInstructionLabel('   '), '');

  const legacyPayload = {
    schemaVersion: 1,
    fmBuild: '27.2.1',
    updatedAtIso: '2027-03-01T10:00:00.000Z',
    roleMappings: {},
    teamInstructionMappings: {},
    styleCodeMappings: {},
    playerInstructionMappings: {
      'ip::0b.4.1.0.0': {
        key: 'ip::0b.4.1.0.0',
        phase: 'ip',
        unitSignature: '0b.4.1.0.0',
        label: 'Pass It Shorter',
        provenance: 'diff_calibrated',
        updatedAtIso: '2027-03-01T10:00:00.000Z',
      },
      'ip::aa.1.2.3.4': {
        key: 'ip::aa.1.2.3.4',
        phase: 'ip',
        unitSignature: 'aa.1.2.3.4',
        label: 'roam from position',
        provenance: 'user_confirmed',
        updatedAtIso: '2027-03-01T10:00:00.000Z',
      },
      'oop::1c.2.0.1.0': {
        key: 'oop::1c.2.0.1.0',
        phase: 'oop',
        unitSignature: '1c.2.0.1.0',
        label: 'CLOSE DOWN MORE',
        provenance: 'diff_calibrated',
        updatedAtIso: '2027-03-01T10:00:00.000Z',
      },
      'oop::2d.3.0.1.0': {
        key: 'oop::2d.3.0.1.0',
        phase: 'oop',
        unitSignature: '2d.3.0.1.0',
        label: 'Close Down Less',
        provenance: 'diff_calibrated',
        updatedAtIso: '2027-03-01T10:00:00.000Z',
      },
    },
    governanceOffsetRules: {},
  };

  // 1. normalizeFm27BinaryDictionary rewrites legacy labels without mutating input or dropping entries
  const normalized = normalizeFm27BinaryDictionary(legacyPayload);
  assert.equal(Object.keys(normalized.playerInstructionMappings).length, 4);
  assert.equal(normalized.playerInstructionMappings['ip::0b.4.1.0.0'].label, 'Shorter Passing');
  assert.equal(
    normalized.playerInstructionMappings['ip::aa.1.2.3.4'].label,
    'Free Movement (Legacy)',
  );
  assert.equal(
    normalized.playerInstructionMappings['oop::1c.2.0.1.0'].label,
    'Trigger Press More Often',
  );
  assert.equal(
    normalized.playerInstructionMappings['oop::2d.3.0.1.0'].label,
    'Trigger Press Less Often',
  );
  assert.equal(legacyPayload.playerInstructionMappings['ip::0b.4.1.0.0'].label, 'Pass It Shorter');

  // 2. loadFm27BinaryDictionary normalizes persisted legacy storage
  storage.setItem(FM27_DICTIONARY_STORAGE_KEY, JSON.stringify(legacyPayload));
  const loaded = loadFm27BinaryDictionary(storage);
  assert.equal(loaded.playerInstructionMappings['ip::0b.4.1.0.0'].label, 'Shorter Passing');
  assert.equal(loaded.playerInstructionMappings['ip::aa.1.2.3.4'].label, 'Free Movement (Legacy)');
  assert.equal(
    loaded.playerInstructionMappings['oop::1c.2.0.1.0'].label,
    'Trigger Press More Often',
  );
  assert.equal(
    loaded.playerInstructionMappings['oop::2d.3.0.1.0'].label,
    'Trigger Press Less Often',
  );
  for (const entry of Object.values(loaded.playerInstructionMappings)) {
    const check = checkFm27ResponseWarnings(entry.label);
    assert.equal(check.passed, true);
    assert.deepEqual(check.warnings, []);
  }

  // 3. previewDictionaryMerge and applyDictionaryMerge upgrade legacy JSON without spurious conflicts
  const preview = previewDictionaryMerge(loaded, JSON.stringify(legacyPayload));
  assert.equal(preview.valid, true);
  assert.equal(preview.stats.conflicts, 0);
  assert.equal(preview.stats.newPlayerInstructions, 0);
  assert.equal(
    preview.incoming!.playerInstructionMappings['ip::aa.1.2.3.4'].label,
    'Free Movement (Legacy)',
  );

  const emptyBase = resetFm27BinaryDictionary();
  const merged = applyDictionaryMerge(
    emptyBase,
    legacyPayload as unknown as typeof emptyBase,
    false,
    storage,
  );
  assert.equal(Object.keys(merged.playerInstructionMappings).length, 4);
  assert.equal(merged.playerInstructionMappings['ip::0b.4.1.0.0'].label, 'Shorter Passing');
  assert.equal(merged.playerInstructionMappings['ip::aa.1.2.3.4'].label, 'Free Movement (Legacy)');
  assert.equal(
    merged.playerInstructionMappings['oop::1c.2.0.1.0'].label,
    'Trigger Press More Often',
  );
  assert.equal(
    merged.playerInstructionMappings['oop::2d.3.0.1.0'].label,
    'Trigger Press Less Often',
  );

  // 4. upsertPlayerInstructionMapping normalizes legacy inputs on write
  let upserted = resetFm27BinaryDictionary();
  upserted = upsertPlayerInstructionMapping(
    upserted,
    { phase: 'ip', unitSignature: '0b.4.1.0.0', label: 'Pass It Shorter' },
    storage,
  );
  upserted = upsertPlayerInstructionMapping(
    upserted,
    { phase: 'ip', unitSignature: 'aa.1.2.3.4', label: 'Roam From Position' },
    storage,
  );
  upserted = upsertPlayerInstructionMapping(
    upserted,
    { phase: 'oop', unitSignature: '1c.2.0.1.0', label: 'Close Down More' },
    storage,
  );
  upserted = upsertPlayerInstructionMapping(
    upserted,
    { phase: 'oop', unitSignature: '2d.3.0.1.0', label: 'Close Down Less' },
    storage,
  );
  assert.equal(upserted.playerInstructionMappings['ip::0b.4.1.0.0'].label, 'Shorter Passing');
  assert.equal(
    upserted.playerInstructionMappings['ip::aa.1.2.3.4'].label,
    'Free Movement (Legacy)',
  );
  assert.equal(
    upserted.playerInstructionMappings['oop::1c.2.0.1.0'].label,
    'Trigger Press More Often',
  );
  assert.equal(
    upserted.playerInstructionMappings['oop::2d.3.0.1.0'].label,
    'Trigger Press Less Often',
  );

  // 5. decodePlayerInstructionsFromDictionary normalizes even unnormalized in-memory dictionaries
  const rawDict = legacyPayload as unknown as typeof emptyBase;
  const decodedIp = decodePlayerInstructionsFromDictionary(
    rawDict,
    [
      {
        index: 0,
        headHex: '0b',
        firstBits: 4,
        secondLow: 1,
        secondMid: 0,
        secondHigh: 0,
        signature: '0b.4.1.0.0',
      },
      {
        index: 1,
        headHex: 'aa',
        firstBits: 1,
        secondLow: 2,
        secondMid: 3,
        secondHigh: 4,
        signature: 'aa.1.2.3.4',
      },
    ],
    'ip',
  );
  assert.deepEqual(decodedIp.decodedLabels, ['Shorter Passing', 'Free Movement (Legacy)']);
  assert.deepEqual(decodedIp.unmappedUnits, []);
  for (const label of decodedIp.decodedLabels) {
    const check = checkFm27ResponseWarnings(`MC PI[${label}]`);
    assert.equal(check.passed, true);
    assert.deepEqual(check.warnings, []);
  }

  const decodedOop = decodePlayerInstructionsFromDictionary(
    rawDict,
    [
      {
        index: 0,
        headHex: '1c',
        firstBits: 2,
        secondLow: 0,
        secondMid: 1,
        secondHigh: 0,
        signature: '1c.2.0.1.0',
      },
      {
        index: 1,
        headHex: '2d',
        firstBits: 3,
        secondLow: 0,
        secondMid: 1,
        secondHigh: 0,
        signature: '2d.3.0.1.0',
      },
    ],
    'oop',
  );
  assert.deepEqual(decodedOop.decodedLabels, [
    'Trigger Press More Often',
    'Trigger Press Less Often',
  ]);
  assert.deepEqual(decodedOop.unmappedUnits, []);
});

test('R589: decodeGovernanceFromDictionary covers u32_le probes, u8_scale_0_20, u8_grade_0_12, out-of-range bounds, and all job security bands', () => {
  const storage = installMemoryStorage();

  // Empty / missing forensics returns null fields
  const seed = createSeedFm27BinaryDictionary('27.1.0');
  const emptyRes = decodeGovernanceFromDictionary(seed, null);
  assert.equal(emptyRes.boardConfidence, null);
  assert.deepEqual(emptyRes.appliedRuleIds, []);

  // Probe buffer:
  // [0]=16 (u8_scale_0_20 -> 80/100 A-)
  // [1]=10 (u8_grade_0_12 -> A-, 83%)
  // [2]=12 (u8_scale_0_20 job_security -> 60% Secure)
  // [3..6]=0x20, 0x4e, 0x00, 0x00 -> u32_le = 20000 (£20,000/wk)
  // [7]=255 (out-of-range for u8_percent_0_100, u8_scale_0_20, u8_grade_0_12)
  const u8Values = [16, 10, 12, 0x20, 0x4e, 0x00, 0x00, 255];
  const forensics: BinaryForensicsSnapshot = {
    fmBuild: '27.1.0',
    sections: [],
    governanceProbes: [
      {
        id: 'probe-1',
        section: 'club',
        anchorLabel: 'board_block',
        anchorOffset: 0,
        windowStart: 0,
        u8Values,
        bytesHex: u8Values.map((b) => b.toString(16).padStart(2, '0')).join(' '),
        candidateDates: [],
      },
    ],
    promiseCandidates: [],
    managerContractProbes: [],
  };

  let dict = resetFm27BinaryDictionary('27.1.0', storage);
  // Out-of-bounds / missing-anchor rules (must be skipped cleanly)
  dict = upsertGovernanceOffsetRule(
    dict,
    {
      targetField: 'board_confidence',
      section: 'club',
      anchorLabel: 'missing_anchor',
      relOffset: 0,
      encoding: 'u8_scale_0_20',
    },
    storage,
  );
  dict = upsertGovernanceOffsetRule(
    dict,
    {
      targetField: 'board_confidence',
      section: 'club',
      anchorLabel: 'board_block',
      relOffset: 7, // 255 > 20 -> invalid u8_scale_0_20
      encoding: 'u8_scale_0_20',
    },
    storage,
  );
  dict = upsertGovernanceOffsetRule(
    dict,
    {
      targetField: 'supporter_confidence',
      section: 'club',
      anchorLabel: 'board_block',
      relOffset: 7, // 255 >= 13 -> invalid u8_grade_0_12
      encoding: 'u8_grade_0_12',
    },
    storage,
  );
  dict = upsertGovernanceOffsetRule(
    dict,
    {
      targetField: 'board_confidence',
      section: 'club',
      anchorLabel: 'board_block',
      relOffset: 7, // 255 > 100 -> invalid u8_percent_0_100
      encoding: 'u8_percent_0_100',
    },
    storage,
  );
  // Out-of-bounds u16_le & u32_le reads
  dict = upsertGovernanceOffsetRule(
    dict,
    {
      targetField: 'manager_wage_pw',
      section: 'club',
      anchorLabel: 'board_block',
      relOffset: 7, // relOffset + 1 >= length
      encoding: 'u16_le',
    },
    storage,
  );
  dict = upsertGovernanceOffsetRule(
    dict,
    {
      targetField: 'manager_wage_pw',
      section: 'club',
      anchorLabel: 'board_block',
      relOffset: 6, // relOffset + 3 >= length
      encoding: 'u32_le',
    },
    storage,
  );
  // Valid rules: u8_scale_0_20 board, u8_grade_0_12 supporter, u8_scale_0_20 job security, u32_le wage
  dict = upsertGovernanceOffsetRule(
    dict,
    {
      targetField: 'board_confidence',
      section: 'club',
      anchorLabel: 'board_block',
      relOffset: 0,
      encoding: 'u8_scale_0_20',
    },
    storage,
  );
  dict = upsertGovernanceOffsetRule(
    dict,
    {
      targetField: 'supporter_confidence',
      section: 'club',
      anchorLabel: 'board_block',
      relOffset: 1,
      encoding: 'u8_grade_0_12',
    },
    storage,
  );
  dict = upsertGovernanceOffsetRule(
    dict,
    {
      targetField: 'job_security',
      section: 'club',
      anchorLabel: 'board_block',
      relOffset: 2,
      encoding: 'u8_scale_0_20',
    },
    storage,
  );
  dict = upsertGovernanceOffsetRule(
    dict,
    {
      targetField: 'manager_wage_pw',
      section: 'club',
      anchorLabel: 'board_block',
      relOffset: 3,
      encoding: 'u32_le',
    },
    storage,
  );

  const decoded = decodeGovernanceFromDictionary(dict, forensics);
  assert.equal(decoded.boardConfidence?.score, 80);
  assert.equal(decoded.boardConfidence?.grade, 'A-');
  assert.match(decoded.boardConfidence?.summary ?? '', /16\/20/);
  assert.equal(decoded.supporterConfidence?.grade, 'B+');
  assert.equal(decoded.supporterConfidence?.score, 77);
  assert.match(decoded.supporterConfidence?.summary ?? '', /Grade B\+/);
  assert.equal(decoded.jobSecurity, 'Secure (60%)');
  assert.equal(decoded.managerWagePw, 20_000);
  assert.equal(decoded.appliedRuleIds.length, 4);

  // Verify remaining job_security bands (Untouchable >= 80, Very Secure >= 65, Stable >= 35, Insecure < 35)
  const checkJobBand = (val: number, expectedPrefix: string) => {
    const d = upsertGovernanceOffsetRule(
      createSeedFm27BinaryDictionary('27.1.0'),
      {
        targetField: 'job_security',
        section: 'club',
        anchorLabel: 'sec',
        relOffset: 0,
        encoding: 'u8_percent_0_100',
      },
      storage,
    );
    const r = decodeGovernanceFromDictionary(d, {
      fmBuild: '27.1.0',
      sections: [],
      governanceProbes: [
        {
          id: 'probe-sec',
          section: 'club',
          anchorLabel: 'sec',
          anchorOffset: 0,
          windowStart: 0,
          u8Values: [val],
          bytesHex: '',
          candidateDates: [],
        },
      ],
      promiseCandidates: [],
      managerContractProbes: [],
    });
    assert.ok(r.jobSecurity?.startsWith(expectedPrefix), `Expected ${expectedPrefix} for ${val}`);
  };
  checkJobBand(85, 'Untouchable');
  checkJobBand(70, 'Very Secure');
  checkJobBand(40, 'Stable');
  checkJobBand(20, 'Insecure');

  // scoreToFm27LetterGrade full ladder
  assert.equal(scoreToFm27LetterGrade(95), 'A+');
  assert.equal(scoreToFm27LetterGrade(86), 'A');
  assert.equal(scoreToFm27LetterGrade(80), 'A-');
  assert.equal(scoreToFm27LetterGrade(74), 'B+');
  assert.equal(scoreToFm27LetterGrade(66), 'B');
  assert.equal(scoreToFm27LetterGrade(60), 'B-');
  assert.equal(scoreToFm27LetterGrade(52), 'C+');
  assert.equal(scoreToFm27LetterGrade(44), 'C');
  assert.equal(scoreToFm27LetterGrade(36), 'C-');
  assert.equal(scoreToFm27LetterGrade(28), 'D');
  assert.equal(scoreToFm27LetterGrade(18), 'E');
  assert.equal(scoreToFm27LetterGrade(5), 'F');
});

test('R920: decodeGovernanceFromDictionary validates job_security encoding bounds, rejects unsupported encodings, scales u8_grade_0_12, and falls back to later valid rules', () => {
  const storage = installMemoryStorage();

  const makeForensics = (u8Values: number[]): BinaryForensicsSnapshot => ({
    fmBuild: '27.1.0',
    sections: [],
    governanceProbes: [
      {
        id: 'probe-sec',
        section: 'club',
        anchorLabel: 'sec_block',
        anchorOffset: 0,
        windowStart: 0,
        u8Values,
        bytesHex: u8Values.map((b) => b.toString(16).padStart(2, '0')).join(' '),
        candidateDates: [],
      },
    ],
    promiseCandidates: [],
    managerContractProbes: [],
  });

  // 1. Out-of-range sentinel / boundary bytes across all three u8 encodings and unsupported u16_le / u32_le
  const invalidCases: Array<{
    encoding: 'u8_scale_0_20' | 'u8_percent_0_100' | 'u8_grade_0_12' | 'u16_le' | 'u32_le';
    bytes: number[];
  }> = [
    { encoding: 'u8_scale_0_20', bytes: [21] },
    { encoding: 'u8_scale_0_20', bytes: [255] },
    { encoding: 'u8_percent_0_100', bytes: [101] },
    { encoding: 'u8_percent_0_100', bytes: [255] },
    { encoding: 'u8_grade_0_12', bytes: [14] },
    { encoding: 'u8_grade_0_12', bytes: [255] },
    { encoding: 'u16_le', bytes: [50, 0] },
    { encoding: 'u32_le', bytes: [50, 0, 0, 0] },
  ];

  for (const { encoding, bytes } of invalidCases) {
    const dict = upsertGovernanceOffsetRule(
      resetFm27BinaryDictionary('27.1.0', storage),
      {
        targetField: 'job_security',
        section: 'club',
        anchorLabel: 'sec_block',
        relOffset: 0,
        encoding,
      },
      storage,
    );
    const res = decodeGovernanceFromDictionary(dict, makeForensics(bytes));
    assert.equal(
      res.jobSecurity,
      null,
      `Expected null jobSecurity for ${encoding} with bytes [${bytes.join(', ')}]`,
    );
    assert.deepEqual(
      res.appliedRuleIds,
      [],
      `Expected invalid ${encoding} rule to stay out of appliedRuleIds`,
    );
  }

  // 2. Valid u8_grade_0_12 values scale cleanly to 0..100%
  const gradeCases: Array<{ raw: number; expected: string }> = [
    { raw: 0, expected: 'Insecure (0%)' },
    { raw: 10, expected: 'Very Secure (77%)' },
    { raw: 13, expected: 'Untouchable (100%)' },
  ];
  for (const { raw, expected } of gradeCases) {
    const dict = upsertGovernanceOffsetRule(
      resetFm27BinaryDictionary('27.1.0', storage),
      {
        targetField: 'job_security',
        section: 'club',
        anchorLabel: 'sec_block',
        relOffset: 0,
        encoding: 'u8_grade_0_12',
      },
      storage,
    );
    const res = decodeGovernanceFromDictionary(dict, makeForensics([raw]));
    assert.equal(res.jobSecurity, expected);
    assert.equal(res.appliedRuleIds.length, 1);
  }

  // 3. Earlier invalid sentinel rule leaves result.jobSecurity null so a later valid rule matches
  let fallbackDict = resetFm27BinaryDictionary('27.1.0', storage);
  fallbackDict = upsertGovernanceOffsetRule(
    fallbackDict,
    {
      targetField: 'job_security',
      section: 'club',
      anchorLabel: 'sec_block',
      relOffset: 0, // byte 255 -> rejected
      encoding: 'u8_scale_0_20',
    },
    storage,
  );
  fallbackDict = upsertGovernanceOffsetRule(
    fallbackDict,
    {
      targetField: 'job_security',
      section: 'club',
      anchorLabel: 'sec_block',
      relOffset: 1, // byte 16 -> 80% Untouchable
      encoding: 'u8_scale_0_20',
    },
    storage,
  );
  const fallbackRes = decodeGovernanceFromDictionary(fallbackDict, makeForensics([255, 16]));
  assert.equal(fallbackRes.jobSecurity, 'Untouchable (80%)');
  assert.deepEqual(fallbackRes.appliedRuleIds, ['job_security::club::sec_block::+1']);

  // 4. buildClubGovernanceState must not mark managerContract.available=true from a sentinel job_security byte
  const sentinelOnlyDict = upsertGovernanceOffsetRule(
    resetFm27BinaryDictionary('27.1.0', storage),
    {
      targetField: 'job_security',
      section: 'club',
      anchorLabel: 'sec_block',
      relOffset: 0,
      encoding: 'u8_scale_0_20',
    },
    storage,
  );
  const gov = buildClubGovernanceState(
    {
      meta: { clubName: 'KVV Zelzate', managerName: 'Bobby Dean', gameDateDmy: '15/11/2027' },
      binaryForensics: makeForensics([255]),
    } as unknown as DecodedFmSavePayload,
    [],
    sentinelOnlyDict,
  );
  assert.equal(gov.managerContract.jobSecurity, null);
  assert.equal(gov.managerContract.available, false);
});

test('R589: computeFmBinaryDiff emits removed setting-unit diffs, sorts governanceByteDiffs by plausibility/delta, and tracks promise deltas', () => {
  const removedUnit = {
    index: 0,
    headHex: '0b',
    firstBits: 4,
    secondLow: 1,
    secondMid: 0,
    secondHigh: 0,
    signature: '0b.4.1.0.0',
  };
  const addedUnit = {
    index: 1,
    headHex: '0c',
    firstBits: 2,
    secondLow: 3,
    secondMid: 0,
    secondHigh: 0,
    signature: '0c.2.3.0.0',
  };

  const saveA: CompactBinaryDiffSnapshot = {
    label: 'Before',
    inGameDate: '01/03/2027',
    tactics: [
      {
        name: 'Tactic A',
        slots: [
          makeSlot({
            ipSettingUnits: [removedUnit],
            oopSettingUnits: [removedUnit],
          }),
        ],
        teamInstructions: {
          styleCode: 100,
          rawTeamInstructionBytes: [0, 0, 4],
        },
      } as DeepTacticRecord,
      {
        index: 1,
        name: 'Extra Tactic Only In A',
        styleName: 'Custom',
        mentality: 'Balanced',
        slots: [],
      } as DeepTacticRecord,
    ],
    binaryForensics: {
      fmBuild: '27.1.0',
      sections: [],
      governanceProbes: [
        {
          id: 'probe-gov-a',
          section: 'club',
          anchorLabel: 'gov',
          anchorOffset: 0,
          windowStart: 0,
          // off 0: 200->250 (neither plausible, delta 50)
          // off 1: 50->60 (plausibleRating only, score 2, delta 10)
          // off 2: 10->12 (both plausibleRating & plausibleGrade, score 3, delta 2)
          // off 3: 5->7 (plausibleGrade only, score 1, delta 2)
          // off 4: 50->55 (plausibleRating only, score 2, delta 5 — should sort before off 1)
          u8Values: [200, 50, 10, 5, 50],
          bytesHex: '',
          candidateDates: [],
        },
      ],
      promiseCandidates: [
        {
          id: 'prom-a',
          section: 'club',
          anchorOffset: 0,
          rawHex: '',
          playerUid: null,
          dueDateDmy: null,
          typeCode: null,
        },
      ],
      managerContractProbes: [],
    },
  };

  const saveB: CompactBinaryDiffSnapshot = {
    label: 'After',
    inGameDate: '02/03/2027',
    tactics: [
      {
        name: 'Tactic A',
        slots: [
          makeSlot({
            ipSettingUnits: [addedUnit],
            oopSettingUnits: [],
          }),
        ],
        teamInstructions: {
          styleCode: 101,
          rawTeamInstructionBytes: [0, 0, 5],
        },
      } as DeepTacticRecord,
    ],
    binaryForensics: {
      fmBuild: '27.1.0',
      sections: [],
      governanceProbes: [
        {
          id: 'probe-gov-b',
          section: 'club',
          anchorLabel: 'gov',
          anchorOffset: 0,
          windowStart: 0,
          u8Values: [250, 60, 12, 7, 55],
          bytesHex: '',
          candidateDates: [],
        },
        {
          id: 'probe-only-b',
          section: 'club',
          anchorLabel: 'only_in_b',
          anchorOffset: 16,
          windowStart: 16,
          u8Values: [1, 2],
          bytesHex: '',
          candidateDates: [],
        },
      ],
      promiseCandidates: [
        {
          id: 'prom-b',
          section: 'club',
          anchorOffset: 4,
          rawHex: '0102',
          playerUid: 42,
          dueDateDmy: '01/06/2027',
          typeCode: 7,
        },
      ],
      managerContractProbes: [],
    },
  };

  const diff = computeFmBinaryDiff(saveA, saveB);
  assert.equal(diff.styleCodeChanges.length, 1);
  assert.equal(diff.teamInstructionByteDiffs.length, 1);

  const removedDiffs = diff.settingUnitDiffs.filter((d) => d.change === 'removed');
  const addedDiffs = diff.settingUnitDiffs.filter((d) => d.change === 'added');
  assert.equal(removedDiffs.length, 2); // ip + oop removed
  assert.equal(addedDiffs.length, 1); // ip added

  // Governance byte diffs sorted by score descending (3 -> 2(d=5) -> 2(d=10) -> 1 -> 0)
  assert.deepEqual(
    diff.governanceByteDiffs.map((g) => g.relOffset),
    [2, 4, 1, 3, 0],
  );
  assert.equal(diff.newPromiseCandidates.length, 1);
  assert.equal(diff.resolvedPromiseCandidates.length, 1);
});

test('R589: previewDictionaryMerge validates malformed JSON, non-objects, missing schemaVersion, and detects style/governance/TI/PI/role conflicts', () => {
  const storage = installMemoryStorage();
  let current = resetFm27BinaryDictionary('27.1.0', storage);
  current = upsertRoleDictionaryMapping(
    current,
    { positionCode: 'MC', phase: 'ip', roleBits: '001101', trailBits: '10', roleName: 'Playmaker' },
    storage,
  );
  current = upsertTeamInstructionMapping(
    current,
    {
      byteIndex: 6,
      matchType: 'exact_value',
      matchValue: 8,
      phase: 'in_possession',
      category: 'Passing',
      label: 'Shorter Passing',
    },
    storage,
  );
  current = upsertStyleCodeMapping(current, 42, 'Gegenpress', 'user_confirmed', storage);
  current = upsertPlayerInstructionMapping(
    current,
    { phase: 'ip', unitSignature: '0b.4.1.0.0', label: 'Shoot Less Often' },
    storage,
  );
  current = upsertGovernanceOffsetRule(
    current,
    {
      targetField: 'board_confidence',
      section: 'club',
      anchorLabel: 'board',
      relOffset: 4,
      encoding: 'u8_percent_0_100',
    },
    storage,
  );

  // Invalid JSON syntax
  const badSyntax = previewDictionaryMerge(current, '{not valid json');
  assert.equal(badSyntax.valid, false);
  assert.ok(badSyntax.error);

  // Non-object root (array & null)
  const arrayRoot = previewDictionaryMerge(current, '[]');
  assert.equal(arrayRoot.valid, false);
  assert.match(arrayRoot.error ?? '', /must be an object/i);

  const nullRoot = previewDictionaryMerge(current, 'null');
  assert.equal(nullRoot.valid, false);

  // Missing or invalid schemaVersion
  const missingSchema = previewDictionaryMerge(current, JSON.stringify({ roleMappings: {} }));
  assert.equal(missingSchema.valid, false);
  assert.match(missingSchema.error ?? '', /schemaVersion/i);

  const zeroSchema = previewDictionaryMerge(current, JSON.stringify({ schemaVersion: 0 }));
  assert.equal(zeroSchema.valid, false);

  // Build incoming dictionary with conflicts in all 5 tables (including style & governance) + new entries
  let incoming = createSeedFm27BinaryDictionary('27.1.0');
  incoming = upsertRoleDictionaryMapping(
    incoming,
    {
      positionCode: 'MC',
      phase: 'ip',
      roleBits: '001101',
      trailBits: '10',
      roleName: 'Box-to-Box',
    },
    storage,
  );
  incoming = upsertTeamInstructionMapping(
    incoming,
    {
      byteIndex: 6,
      matchType: 'exact_value',
      matchValue: 8,
      phase: 'in_possession',
      category: 'Passing',
      label: 'More Direct Passing',
    },
    storage,
  );
  incoming = upsertStyleCodeMapping(incoming, 42, 'Tiki-Taka', 'imported', storage);
  incoming = upsertStyleCodeMapping(incoming, 99, 'Wing Play', 'imported', storage);
  incoming = upsertPlayerInstructionMapping(
    incoming,
    { phase: 'ip', unitSignature: '0b.4.1.0.0', label: 'Take More Risks' },
    storage,
  );
  incoming = upsertGovernanceOffsetRule(
    incoming,
    {
      targetField: 'board_confidence',
      section: 'club',
      anchorLabel: 'board',
      relOffset: 4,
      encoding: 'u8_scale_0_20', // encoding conflict with current u8_percent_0_100
    },
    storage,
  );
  incoming = upsertGovernanceOffsetRule(
    incoming,
    {
      targetField: 'supporter_confidence',
      section: 'club',
      anchorLabel: 'fans',
      relOffset: 8,
      encoding: 'u8_grade_0_12',
    },
    storage,
  );

  const preview = previewDictionaryMerge(current, exportDictionaryJson(incoming));
  assert.equal(preview.valid, true);
  assert.equal(preview.stats.conflicts, 5);
  assert.equal(preview.stats.newStyleCodes, 1);
  assert.equal(preview.stats.newGovernanceRules, 1);
  assert.ok(preview.stats.conflictKeys.some((k) => k.startsWith('role:')));
  assert.ok(preview.stats.conflictKeys.some((k) => k.startsWith('ti:')));
  assert.ok(preview.stats.conflictKeys.some((k) => k.startsWith('style:42')));
  assert.ok(preview.stats.conflictKeys.some((k) => k.startsWith('pi:')));
  assert.ok(preview.stats.conflictKeys.some((k) => k.startsWith('gov:')));

  // applyDictionaryMerge with overwriteConflicts = false keeps current, true overwrites
  const mergedKeep = applyDictionaryMerge(current, preview.incoming!, false, storage);
  assert.equal(mergedKeep.styleCodeMappings['42']?.styleName, 'Gegenpress');
  assert.equal(mergedKeep.styleCodeMappings['99']?.styleName, 'Wing Play');

  const mergedOverwrite = applyDictionaryMerge(current, preview.incoming!, true, storage);
  assert.equal(mergedOverwrite.styleCodeMappings['42']?.styleName, 'Tiki-Taka');
});

test('R589: dictionary storage, mutator guardrails, role_bits_only fallback, and anonymized probe summary handle edge inputs', () => {
  // loadFm27BinaryDictionary with null storage, empty storage, and corrupt JSON
  assert.equal(loadFm27BinaryDictionary(null).schemaVersion >= 1, true);
  const storage = installMemoryStorage();
  storage.clear();
  assert.equal(Object.keys(loadFm27BinaryDictionary(storage).roleMappings).length, 0);
  storage.setItem(FM27_DICTIONARY_STORAGE_KEY, '{corrupt');
  assert.equal(Object.keys(loadFm27BinaryDictionary(storage).roleMappings).length, 0);

  // saveFm27BinaryDictionary quota failure branch
  const failingStorage = {
    getItem: () => null,
    setItem: () => {
      const err = new Error('QuotaExceededError');
      err.name = 'QuotaExceededError';
      throw err;
    },
    removeItem: () => {},
  };
  const saved = saveFm27BinaryDictionary(createSeedFm27BinaryDictionary('27.1.0'), failingStorage);
  assert.equal(saved.fmBuild, '27.1.0');

  // Key builder null paths & mutator guardrails
  assert.equal(buildRoleCoreKey({}), null);
  assert.equal(buildRoleDictionaryKey({ positionCode: 'MC', phase: 'ip' }), null);
  assert.equal(getSlotPositionBucket('UNKNOWN_POS'), 'MC');

  let dict = createSeedFm27BinaryDictionary('27.1.0');
  assert.equal(
    upsertRoleDictionaryMapping(dict, { positionCode: 'MC', phase: 'ip', roleName: '' }, storage),
    dict,
  );
  assert.equal(
    upsertTeamInstructionMapping(
      dict,
      {
        byteIndex: 99,
        matchType: 'exact_value',
        matchValue: 1,
        phase: 'in_possession',
        category: '',
        label: 'Test',
      },
      storage,
    ),
    dict,
  );
  assert.equal(upsertStyleCodeMapping(dict, Number.NaN, 'Bad', 'user_confirmed', storage), dict);
  assert.equal(upsertStyleCodeMapping(dict, 12, '   ', 'user_confirmed', storage), dict);
  assert.equal(
    upsertPlayerInstructionMapping(
      dict,
      { phase: 'ip', unitSignature: '', label: 'Test' },
      storage,
    ),
    dict,
  );

  // decodeRoleFromDictionary role_bits_only fallback when trailBits differs
  dict = upsertRoleDictionaryMapping(
    dict,
    {
      positionCode: 'MC',
      phase: 'ip',
      roleBits: '0x1234',
      trailBits: '0x1',
      roleName: 'Central Midfielder',
    },
    storage,
  );
  const fallbackHit = decodeRoleFromDictionary(dict, {
    positionCode: 'MC',
    phase: 'ip',
    roleBits: '0x1234',
    trailBits: '0x999',
  });
  assert.equal(fallbackHit?.matchType, 'role_bits_only');
  assert.equal(fallbackHit?.roleName, 'Central Midfielder');

  // decodePlayerInstructionsFromDictionary empty/null units
  assert.deepEqual(decodePlayerInstructionsFromDictionary(dict, null, 'ip'), {
    decodedLabels: [],
    unmappedUnits: [],
  });

  // decodeTeamInstructionsFromDictionary null rawBytes & missing styleCode
  const tiEmpty = decodeTeamInstructionsFromDictionary(dict, { rawBytes: null, styleCode: null });
  assert.equal(tiEmpty.styleName, null);
  assert.deepEqual(tiEmpty.byteDetails, []);

  // exportAnonymizedProbeSummary with minimal fields
  const probeJson = exportAnonymizedProbeSummary({
    fmBuild: '27.1.0',
    tactics: [
      {
        name: 'Sparse',
        inPossessionFormation: '4-3-3',
        outOfPossessionFormation: '4-4-2',
        mentality: 'Balanced',
        styleName: 'Custom',
        slots: [
          { slotIndex: 0, position: 'GK', outOfPossessionPosition: 'GK' } as TacticSlotAssignment,
        ],
      } as DeepTacticRecord,
    ],
    binaryForensics: null,
  });
  const parsedProbe = JSON.parse(probeJson) as {
    fmsaveVersion: string;
    promiseCandidateCount: number;
    tactics: Array<{ slots: Array<{ ipRoleBits: string | null }> }>;
  };
  assert.equal(parsedProbe.fmsaveVersion, 'unknown');
  assert.equal(parsedProbe.promiseCandidateCount, 0);
  assert.equal(parsedProbe.tactics[0]?.slots[0]?.ipRoleBits, null);
});

test('R600: FM27_TEAM_INSTRUCTION_CATALOG, FM27_INSTRUCTION_GROUPS, and decodeFm27TeamInstructionsFromBytes share exact 70-label parity', () => {
  // Phase converter helper
  assert.equal(toSnakeCaseTeamInstructionPhase('inPossession'), 'in_possession');
  assert.equal(toSnakeCaseTeamInstructionPhase('inTransition'), 'in_transition');
  assert.equal(toSnakeCaseTeamInstructionPhase('outOfPossession'), 'out_of_possession');

  assert.equal(FM27_CANONICAL_TEAM_INSTRUCTION_GROUPS.length, 27);
  assert.equal(FM27_INSTRUCTION_GROUPS.length, 27);
  assert.equal(FM27_TEAM_INSTRUCTION_CATALOG.length, 27);

  const catalogLabels = FM27_TEAM_INSTRUCTION_CATALOG.flatMap((item) => item.options);
  const catalogSet = new Set(catalogLabels);
  assert.equal(catalogLabels.length, 70, 'Expected 70 total catalog options');
  assert.equal(catalogSet.size, 70, 'Expected 70 unique catalog options');

  const synergyLabels = FM27_INSTRUCTION_GROUPS.flatMap((group) => [...group.options]);
  const synergySet = new Set(synergyLabels);
  assert.deepEqual(Array.from(catalogSet).sort(), Array.from(synergySet).sort());

  // Collect every label producible by decodeFm27TeamInstructionsFromBytes across bytes 6..16
  const nativeSet = new Set<string>();
  for (let byteIndex = 6; byteIndex <= 16; byteIndex += 1) {
    for (let val = 0; val <= 0xff; val += 1) {
      const bytes = new Array<number>(19).fill(0);
      bytes[byteIndex] = val;
      const decoded = decodeFm27TeamInstructionsFromBytes(bytes, null);
      for (const lbl of [
        ...decoded.inPossession,
        ...decoded.inTransition,
        ...decoded.outOfPossession,
      ]) {
        nativeSet.add(lbl);
      }
    }
  }
  assert.equal(nativeSet.size, 70, 'Native decoder must emit exactly 70 canonical labels');
  assert.deepEqual(Array.from(catalogSet).sort(), Array.from(nativeSet).sort());
});

test('R600: legacy team instruction labels normalize without mutating inputs, avoid merge conflicts, and deduplicate against native decode', () => {
  const storage = installMemoryStorage();
  resetFm27BinaryDictionary();

  // Direct helper checks
  assert.equal(normalizeTeamInstructionLabel('Play Out of Defence'), 'Play Through Press');
  assert.equal(normalizeTeamInstructionLabel('  play out of defense  '), 'Play Through Press');
  assert.equal(normalizeTeamInstructionLabel('Fairly Narrow'), 'Width: Narrower');
  assert.equal(normalizeTeamInstructionLabel('Fairly Wide'), 'Width: Wider');
  assert.equal(normalizeTeamInstructionLabel('Wide'), 'Width: Much Wider');
  assert.equal(normalizeTeamInstructionLabel('Take Short Kicks'), 'Short Goal Kicks');
  assert.equal(normalizeTeamInstructionLabel('Roll It Out'), 'Short Goal Kicks');
  assert.equal(normalizeTeamInstructionLabel('Take Long Kicks'), 'Long Goal Kicks');
  assert.equal(
    normalizeTeamInstructionLabel('Focus Play Through the Middle'),
    'Focus Play Through Middle',
  );
  assert.equal(normalizeTeamInstructionLabel('Time Wasting'), 'Waste Time More Often');
  assert.equal(
    normalizeTeamInstructionLabel('More Often', 'Trigger Press'),
    'Trigger Press More Often',
  );
  assert.equal(
    normalizeTeamInstructionLabel('Much Less Often', 'Trigger Press'),
    'Trigger Press Much Less Often',
  );
  assert.equal(
    normalizeTeamInstructionLabel('Trigger Press: More Often', 'Trigger Press'),
    'Trigger Press More Often',
  );
  // Bare frequency outside Trigger Press category is preserved verbatim
  assert.equal(normalizeTeamInstructionLabel('More Often', 'Custom Category'), 'More Often');
  // Unrecognized custom labels are preserved
  assert.equal(
    normalizeTeamInstructionLabel('Custom House Press Rule', 'Custom'),
    'Custom House Press Rule',
  );
  assert.equal(normalizeTeamInstructionLabel('   '), '');

  // Immutability & upgrade inside normalizeFm27BinaryDictionary
  const legacyPayload = {
    schemaVersion: 1,
    fmBuild: '27.2.1',
    updatedAtIso: '2027-03-01T10:00:00.000Z',
    roleMappings: {},
    teamInstructionMappings: {
      ti_6_mask_128: {
        key: 'ti_6_mask_128',
        byteIndex: 6,
        matchType: 'bitmask' as const,
        matchValue: 0x80,
        phase: 'in_possession' as const,
        category: 'Build-Up',
        label: 'Play Out of Defence',
        provenance: 'diff_calibrated' as const,
        updatedAtIso: '2027-03-01T10:00:00.000Z',
      },
      ti_14_mask_4: {
        key: 'ti_14_mask_4',
        byteIndex: 14,
        matchType: 'bitmask' as const,
        matchValue: 0x04,
        phase: 'out_of_possession' as const,
        category: 'Trigger Press',
        label: 'More Often',
        provenance: 'diff_calibrated' as const,
        updatedAtIso: '2027-03-01T10:00:00.000Z',
      },
      ti_11_mask_16: {
        key: 'ti_11_mask_16',
        byteIndex: 11,
        matchType: 'bitmask' as const,
        matchValue: 0x10,
        phase: 'in_transition' as const,
        category: 'GK Distribution',
        label: 'Roll It Out',
        provenance: 'user_confirmed' as const,
        updatedAtIso: '2027-03-01T10:00:00.000Z',
      },
      ti_16_128: {
        key: 'ti_16_128',
        byteIndex: 16,
        matchType: 'exact_value' as const,
        matchValue: 0x80,
        phase: 'out_of_possession' as const,
        category: 'Custom',
        label: 'My Custom Label',
        provenance: 'user_confirmed' as const,
        updatedAtIso: '2027-03-01T10:00:00.000Z',
      },
    },
    styleCodeMappings: {},
    playerInstructionMappings: {},
    governanceOffsetRules: {},
  };
  const snapshotBefore = JSON.stringify(legacyPayload);
  const normalized = normalizeFm27BinaryDictionary(legacyPayload);
  assert.equal(JSON.stringify(legacyPayload), snapshotBefore, 'Input payload must not be mutated');
  assert.equal(normalized.teamInstructionMappings.ti_6_mask_128?.label, 'Play Through Press');
  assert.equal(normalized.teamInstructionMappings.ti_14_mask_4?.label, 'Trigger Press More Often');
  assert.equal(normalized.teamInstructionMappings.ti_11_mask_16?.label, 'Short Goal Kicks');
  assert.equal(normalized.teamInstructionMappings.ti_16_128?.label, 'My Custom Label');

  // Preview merge against a canonical dictionary must report zero spurious conflicts
  const previewFromLegacy = previewDictionaryMerge(normalized, JSON.stringify(legacyPayload));
  assert.equal(previewFromLegacy.valid, true);
  assert.equal(previewFromLegacy.stats.conflicts, 0);

  // Decode returns canonical label without category colon prefix and deduplicates with nativeTi
  storage.setItem(FM27_DICTIONARY_STORAGE_KEY, JSON.stringify(legacyPayload));
  const reloaded = loadFm27BinaryDictionary(storage);
  const rawBytes = new Array<number>(19).fill(0);
  rawBytes[6] = 0x80; // Play Through Press
  rawBytes[14] = 0x04; // Trigger Press More Often
  const dictTi = decodeTeamInstructionsFromDictionary(reloaded, { rawBytes, styleCode: null });
  const nativeTi = decodeFm27TeamInstructionsFromBytes(rawBytes, null);

  assert.deepEqual(dictTi.inPossession, ['Play Through Press']);
  assert.deepEqual(dictTi.outOfPossession, ['Trigger Press More Often']);
  assert.equal(
    dictTi.outOfPossession.some((l) => l.includes('Trigger Press:')),
    false,
  );
  assert.deepEqual(Array.from(new Set([...nativeTi.outOfPossession, ...dictTi.outOfPossession])), [
    'Trigger Press More Often',
  ]);
  assert.deepEqual(
    Array.from(
      new Set([
        ...(nativeTi.labelsByByteIndex[14] || []),
        ...(dictTi.byteDetails[14]?.decodedLabels || []),
      ]),
    ),
    ['Trigger Press More Often'],
  );
});
