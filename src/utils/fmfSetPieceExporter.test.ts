import test from 'node:test';
import assert from 'node:assert/strict';
import { zstdCompressSync } from 'node:zlib';
import {
  AOM_V4_HEADER,
  FMF_REV60_STREAM_REVISION,
  FMF_V8_HEADER,
  FMF_V8_MAGIC,
  FMF_V8_VERSION,
  SET_PIECE_PACK_HANDLER,
  SP_CATEGORY_SPECS,
  SP_EXTENSIONS,
  SP_HANDLERS,
  ZSTD_MAGIC,
  auditImportedFmfRoutine,
  buildAomDetails,
  buildRev60RoutineData,
  decodeRev60RoutineStream,
  decodeZstdFrame,
  decodeZstdRawFrame,
  encodeRev60RoutineStream,
  encodeZstdRawFrame,
  getFmfExtensionForCategory,
  parseAomDetails,
  parseFmfV8Archive,
  serializeSetPiecePackFmf,
  serializeSetPieceRoutineFmf,
  triggerFmfDownload,
} from './fmfSetPieceExporter';
import { buildDynamicSetPieceRoutines } from './fmSyncEngine';
import type { PlayerRecord, SetPieceCategoryKey } from '../types/fm27';

function makeTestPlayer(
  id: string,
  name: string,
  position: string,
  attrs: Partial<PlayerRecord['attributes']> = {},
): PlayerRecord {
  return {
    id,
    number: 1,
    name,
    age: 24,
    position,
    ipRole: 'CM',
    oopRole: 'CM',
    ability: 3.5,
    potential: 4.0,
    wagePw: 1500,
    expires: '30/06/2029',
    status: 'Starter',
    apps: '10',
    minutes: 900,
    rating: 7.2,
    goals: 2,
    xG: 1.5,
    xGPer90: 0.15,
    assists: 2,
    xA: 1.2,
    xAPer90: 0.12,
    drbPer90: 1.1,
    prPassesPer90: 4.2,
    hdrPct: 68,
    intPer90: 1.4,
    tckPct: 81,
    personality: 'Balanced',
    nation: 'NED',
    attributes: {
      pace: 14,
      acceleration: 14,
      stamina: 14,
      jumpingReach: 13,
      determination: 14,
      passing: 14,
      finishing: 12,
      tackling: 13,
      firstTouch: 14,
      decisions: 14,
      workRate: 14,
      offTheBall: 13,
      heading: 13,
      corners: 12,
      crossing: 13,
      technique: 14,
      freeKicks: 13,
      longShots: 12,
      longThrows: 11,
      marking: 13,
      positioning: 13,
      penalties: 12,
      composure: 14,
      bravery: 13,
      strength: 13,
      balance: 13,
      ...attrs,
    },
    notes: 'Test squad player',
  };
}

function writeUint32LE(target: Uint8Array, offset: number, value: number): void {
  const v = value >>> 0;
  target[offset] = v & 0xff;
  target[offset + 1] = (v >>> 8) & 0xff;
  target[offset + 2] = (v >>> 16) & 0xff;
  target[offset + 3] = (v >>> 24) & 0xff;
}

function writeUint64LE(target: Uint8Array, offset: number, value: number): void {
  const lo = value >>> 0;
  const hi = Math.floor(value / 0x1_0000_0000) >>> 0;
  writeUint32LE(target, offset, lo);
  writeUint32LE(target, offset + 4, hi);
}

function encodeLpString(value: string): Uint8Array {
  const raw = new TextEncoder().encode(value);
  const out = new Uint8Array(4 + raw.byteLength);
  writeUint32LE(out, 0, raw.byteLength);
  out.set(raw, 4);
  return out;
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((acc, p) => acc + p.byteLength, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const part of parts) {
    out.set(part, pos);
    pos += part.byteLength;
  }
  return out;
}

/**
 * Builds a real Zstandard-compressed FMF v8 archive (like FM27 writes on disk)
 * using Node's native `zstdCompressSync` for all chunks and TOC.
 */
function buildCompressedFmfV8Archive(
  category: SetPieceCategoryKey,
  title: string,
  payloadBytes: Uint8Array,
  handlerOverride?: string,
): Uint8Array {
  const spec = SP_CATEGORY_SPECS[category];
  const detailsBytes = buildAomDetails(
    handlerOverride ?? spec.handler,
    title,
    'Compressed FM27 test',
  );
  const chunk0 = new Uint8Array(zstdCompressSync(payloadBytes));
  const chunk1 = new Uint8Array(zstdCompressSync(detailsBytes));

  const encodeEntry = (name: string, ext: string, offset: number, stored: number, raw: number) => {
    const meta = new Uint8Array(40);
    writeUint64LE(meta, 0, offset);
    writeUint64LE(meta, 8, stored);
    writeUint64LE(meta, 16, raw);
    writeUint64LE(meta, 24, 1_700_000_000);
    writeUint64LE(meta, 32, 1_700_000_000);
    return concatBytes([encodeLpString(name), encodeLpString(ext), meta]);
  };

  const one = new Uint8Array(4);
  writeUint32LE(one, 0, 1);
  const zero = new Uint8Array(4);

  const toc = concatBytes([
    encodeLpString(title),
    one,
    encodeEntry(title, spec.extension, 0, chunk0.byteLength, payloadBytes.byteLength),
    one,
    encodeLpString('_data'),
    one,
    encodeEntry('details', '.aom', chunk0.byteLength, chunk1.byteLength, detailsBytes.byteLength),
    zero,
  ]);

  const body = concatBytes([chunk0, chunk1]);
  const compressedToc = new Uint8Array(zstdCompressSync(toc));

  const dirPointer = new Uint8Array(17);
  writeUint64LE(dirPointer, 0, 17 + body.byteLength);
  writeUint64LE(dirPointer, 8, 17);
  dirPointer[16] = 3;

  return concatBytes([FMF_V8_HEADER, dirPointer, body, FMF_V8_HEADER, compressedToc]);
}

const SAMPLE_SQUAD: PlayerRecord[] = [
  makeTestPlayer('cb1', 'Josip Sutalo', 'D (C)', { jumpingReach: 17, heading: 16, marking: 16 }),
  makeTestPlayer('st1', 'Brian Brobbey', 'ST (C)', {
    jumpingReach: 15,
    heading: 15,
    finishing: 16,
  }),
  makeTestPlayer('cm1', 'Branco van den Boomen', 'M (C)', {
    freeKicks: 17,
    corners: 16,
    longShots: 15,
    penalties: 16,
    composure: 16,
  }),
  makeTestPlayer('am1', 'Steven Berghuis', 'AM (RC)', {
    freeKicks: 16,
    crossing: 16,
    technique: 17,
    penalties: 15,
    composure: 15,
  }),
  makeTestPlayer('lb1', 'Jorrel Hato', 'D (LC)', {
    pace: 16,
    acceleration: 16,
    longThrows: 15,
    strength: 14,
  }),
  makeTestPlayer('rb1', 'Devyne Rensch', 'D (R)', {
    pace: 15,
    acceleration: 15,
    tackling: 15,
    longThrows: 13,
  }),
];

test('R447: encodeZstdRawFrame and decodeZstdFrame handle raw-block and compressed RFC 8878 Zstandard frames', () => {
  const sample = new TextEncoder().encode(
    'FM27 Set Piece Routine Payload · Visible Attributes Only · '.repeat(20),
  );

  // Raw-block Zstd round-trip
  const rawFrame = encodeZstdRawFrame(sample);
  assert.deepEqual(Array.from(rawFrame.subarray(0, 4)), Array.from(ZSTD_MAGIC));
  assert.equal(rawFrame[4], 0xa0); // Single_Segment=1, 4-byte FCS
  assert.deepEqual(decodeZstdFrame(rawFrame), sample);
  assert.deepEqual(decodeZstdRawFrame(rawFrame), sample);

  // Real compressed Zstandard frame (FSE/Huffman compressed blocks)
  const compressedFrame = new Uint8Array(zstdCompressSync(sample));
  assert.ok(compressedFrame.byteLength < sample.byteLength, 'Expected actual Zstd compression');
  assert.deepEqual(decodeZstdFrame(compressedFrame), sample);

  // Empty payload round-trips cleanly
  const emptyFrame = encodeZstdRawFrame(new Uint8Array(0));
  assert.deepEqual(decodeZstdFrame(emptyFrame), new Uint8Array(0));

  // Multi-block payload (>64 KiB) round-trips cleanly
  const largePayload = new Uint8Array(140_000);
  for (let i = 0; i < largePayload.length; i += 1) {
    largePayload[i] = i & 0xff;
  }
  const largeFrame = encodeZstdRawFrame(largePayload);
  assert.deepEqual(decodeZstdFrame(largeFrame), largePayload);
});

test('R447: serializeSetPieceRoutineFmf emits spec-compliant FMF v8 binary archives for all 10 categories with exact handlers and zero CA/PA', () => {
  const summary = buildDynamicSetPieceRoutines(SAMPLE_SQUAD);
  const coveredCategories = new Set<SetPieceCategoryKey>();

  const expectedHandlers: Record<SetPieceCategoryKey, string> = {
    defending_corners: 'DEFEND_CORNER_ROUTINE_TYPE_HANDLER',
    defending_fk_direct: 'DEFEND_FREE_KICK_ROUTINE_TYPE_HANDLER',
    defending_fk_wide: 'DEFEND_ID_WIDE_FREE_KICK_ROUTINE_TYPE_HANDLER',
    defending_fk_indirect: 'DEFEND_ID_DEEP_FREE_KICK_ROUTINE_TYPE_HANDLER',
    defending_throw_ins: 'DEFEND_LONG_THROW_IN_ROUTINE_TYPE_HANDLER',
    attacking_corners: 'ATTACK_CORNER_ROUTINE_TYPE_HANDLER',
    attacking_fk_direct: 'ATTACK_FREE_KICK_ROUTINE_TYPE_HANDLER',
    attacking_fk_wide: 'ATTACK_ID_WIDE_FREE_KICK_ROUTINE_TYPE_HANDLER',
    attacking_fk_indirect: 'ATTACK_ID_DEEP_FREE_KICK_ROUTINE_TYPE_HANDLER',
    attacking_throw_ins: 'THROW_IN_ROUTINE_TYPE_HANDLER',
  };

  for (const routine of summary.routines) {
    assert.ok(routine.category, `Expected category on routine ${routine.id}`);
    coveredCategories.add(routine.category);

    const file = serializeSetPieceRoutineFmf(routine, 'AFC Ajax');
    assert.equal(file.extension, SP_EXTENSIONS[routine.category]);
    assert.equal(file.extension, getFmfExtensionForCategory(routine.category));
    assert.equal(file.handler, expectedHandlers[routine.category]);
    assert.equal(file.handler, SP_HANDLERS[routine.category]);
    assert.ok(file.filename.endsWith(file.extension));
    assert.ok(file.filename.startsWith('afc-ajax-'));

    // Verify 9-byte FMF v8 header (0201666d662e080000) and 17-byte directory pointer
    assert.deepEqual(Array.from(file.bytes.subarray(0, 6)), Array.from(FMF_V8_MAGIC));
    assert.deepEqual(Array.from(file.bytes.subarray(0, 9)), Array.from(FMF_V8_HEADER));
    assert.equal(file.bytes[17], 17); // bodyOffset low byte = 17
    assert.equal(file.bytes[25], 3); // flags = 3

    // Round-trip decode via parseFmfV8Archive
    const parsed = parseFmfV8Archive(file.bytes);
    assert.equal(parsed.version, FMF_V8_VERSION);
    assert.equal(parsed.revision, FMF_REV60_STREAM_REVISION);
    assert.equal(parsed.handler, expectedHandlers[routine.category]);
    assert.equal(parsed.category, routine.category);
    assert.equal(parsed.isPack, false);
    assert.equal(parsed.entryCount, 1);
    assert.equal(parsed.routine.groups.length, 8);
    assert.equal(parsed.routine.frequency, 1);
    assert.ok(parsed.slots.length > 0, `Expected decoded slots for ${routine.category}`);

    const spec = SP_CATEGORY_SPECS[routine.category];
    if (spec.hasSwing) {
      assert.ok(parsed.routine.swing === 0 || parsed.routine.swing === 1);
    } else {
      assert.equal(parsed.routine.swing, 255);
    }
    if (spec.hasStrategy) {
      assert.notEqual(parsed.routine.strategy, 255);
    } else {
      assert.equal(parsed.routine.strategy, 255);
    }

    // Zero raw CA/PA exposure in binary archive bytes or decoded metadata
    const rawAscii = new TextDecoder('latin1').decode(file.bytes);
    assert.doesNotMatch(
      rawAscii,
      /\b(?:current_ability|potential_ability|raw CA|raw PA|CA\/PA)\b/i,
    );
  }

  assert.equal(
    coveredCategories.size,
    10,
    'Expected all 10 FM27 set-piece categories to be covered',
  );

  // Combined FMF v8 pack archive verification
  const pack = serializeSetPiecePackFmf(summary.routines, 'AFC Ajax');
  assert.equal(pack.filename, 'afc-ajax-set-pieces-pack.fmf');
  assert.equal(pack.entries.length, summary.routines.length);
  assert.deepEqual(Array.from(pack.bytes.subarray(0, 9)), Array.from(FMF_V8_HEADER));
  const parsedPack = parseFmfV8Archive(pack.bytes);
  assert.equal(parsedPack.version, FMF_V8_VERSION);
  assert.equal(parsedPack.handler, SET_PIECE_PACK_HANDLER);
  assert.equal(parsedPack.isPack, true);
  assert.equal(parsedPack.entryCount, summary.routines.length);

  // Safe no-op in headless Node (no document)
  assert.doesNotThrow(() => triggerFmfDownload(pack.filename, pack.bytes));
});

test('R447: parseFmfV8Archive decodes real Zstandard-compressed FM27 archives with backups and custom frequency', () => {
  const routineData = {
    category: 'attacking_corners' as const,
    handler: SP_HANDLERS.attacking_corners,
    kind: 5,
    name: 'Near Post Overload',
    swing: 0, // Inswinger
    strategy: 0, // Near Post
    groups: [[1, 2], [4], [5], [6, 7], [], [0], [], []],
    priority: [0, 1, 2, 3, 5],
    backups: [[2, 1], [5], [0], [0, 0], [], [0], [], []],
    frequency: 2, // More often
    opaqueFlags: 1,
  };

  const rev60Stream = encodeRev60RoutineStream(routineData);
  const compressedArchive = buildCompressedFmfV8Archive(
    'attacking_corners',
    'Near Post Overload',
    rev60Stream,
  );

  const decoded = parseFmfV8Archive(compressedArchive);
  assert.equal(decoded.version, 8);
  assert.equal(decoded.revision, 60);
  assert.equal(decoded.category, 'attacking_corners');
  assert.equal(decoded.handler, 'ATTACK_CORNER_ROUTINE_TYPE_HANDLER');
  assert.equal(decoded.title, 'Near Post Overload');
  assert.equal(decoded.deliveryLabel, 'Inswinger · Aim For Near Post');
  assert.equal(decoded.takerFootLabel, 'Opposite (Inswing)');
  assert.equal(decoded.frequency, 2);
  assert.equal(decoded.frequencyLabel, 'More Often');
  assert.deepEqual(decoded.routine.groups, routineData.groups);
  assert.deepEqual(decoded.routine.priority, routineData.priority);
  assert.deepEqual(decoded.routine.backups, routineData.backups);
  assert.equal(decoded.routine.opaqueFlags, 1);
  assert.equal(decoded.slots.length, 7);
  assert.equal(decoded.slots[0].instruction, 'Attack Near Post');
  assert.equal(decoded.slots[0].backupTaskId, 2);
});

test('R447: decodeZstdFrame enforces strict pre-allocation FCS, frame-size, and decompressed-byte caps', () => {
  // Invalid magic and too-short frames
  assert.throws(() => decodeZstdFrame(new Uint8Array(4)), /too short/);
  const badMagic = encodeZstdRawFrame(new TextEncoder().encode('hello'));
  badMagic[0] = 0x00;
  assert.throws(() => decodeZstdFrame(badMagic), /magic mismatch/);

  // Oversized declared FCS rejected before allocation
  for (const oversizedFcs of [1, 256 * 1024 * 1024, 4_294_674_813, 0xffff_ffff]) {
    const malformedFrame = new Uint8Array(12);
    malformedFrame.set(ZSTD_MAGIC, 0);
    malformedFrame[4] = 0xa0;
    writeUint32LE(malformedFrame, 5, oversizedFcs);
    malformedFrame[9] = 0x01;
    malformedFrame[10] = 0x00;
    malformedFrame[11] = 0x00;

    assert.throws(
      () => decodeZstdFrame(malformedFrame),
      /exceeds/,
      `Expected oversized FCS=${oversizedFcs} to throw before allocation`,
    );
  }

  // Custom frame size and decompressed byte caps
  const sample = new TextEncoder().encode('A'.repeat(2048));
  const compressed = new Uint8Array(zstdCompressSync(sample));
  assert.throws(() => decodeZstdFrame(compressed, { maxFrameBytes: 10 }), /exceeds 10 byte limit/);
  assert.throws(
    () => decodeZstdFrame(compressed, { maxDecompressedBytes: 512 }),
    /exceeds 512 byte limit/,
  );
});

test('R447: parseFmfV8Archive, parseAomDetails, and decodeRev60RoutineStream reject malformed/corrupted archives', () => {
  // 1. Too short / bad magic / bad version
  assert.throws(() => parseFmfV8Archive(new Uint8Array(20)), /too short/);
  const routine = buildDynamicSetPieceRoutines(SAMPLE_SQUAD).routines[0];
  const validBytes = serializeSetPieceRoutineFmf(routine, 'AFC Ajax').bytes;

  const badMagic = new Uint8Array(validBytes);
  badMagic[0] = 0xff;
  assert.throws(() => parseFmfV8Archive(badMagic), /magic mismatch/);

  const badVersion = new Uint8Array(validBytes);
  badVersion[6] = 7;
  assert.throws(() => parseFmfV8Archive(badVersion), /Unsupported FMF version/);

  // 2. Corrupted trailing header / directory pointer out of bounds
  const badPointer = new Uint8Array(validBytes);
  writeUint64LE(badPointer, 9, 999_999);
  assert.throws(() => parseFmfV8Archive(badPointer), /directory pointer out of bounds/);

  // 3. Unknown routine handler inside _data/details.aom
  const rev60 = encodeRev60RoutineStream(buildRev60RoutineData(routine, 'attacking_corners'));
  const unknownHandlerArchive = buildCompressedFmfV8Archive(
    'attacking_corners',
    'Unknown',
    rev60,
    'UNKNOWN_CUSTOM_HANDLER',
  );
  assert.throws(() => parseFmfV8Archive(unknownHandlerArchive), /Unsupported FMF routine handler/);

  // 4. AOM v4 validation
  assert.throws(() => parseAomDetails(new Uint8Array(4)), /too short/);
  const badAom = new Uint8Array(AOM_V4_HEADER.byteLength + 8);
  badAom.set(AOM_V4_HEADER, 0);
  badAom[6] = 9; // bad version
  assert.throws(() => parseAomDetails(badAom), /Unsupported _data\/details\.aom version/);

  // 5. Rev-60 stream validation (bad revision and bad sentinel)
  const badRev = new Uint8Array(rev60);
  badRev[6] = 59;
  assert.throws(
    () => decodeRev60RoutineStream(badRev, 'attacking_corners'),
    /Unsupported set-piece stream revision/,
  );
  const badSentinel = new Uint8Array(rev60);
  badSentinel[badSentinel.byteLength - 2] = 0x00;
  assert.throws(
    () => decodeRev60RoutineStream(badSentinel, 'attacking_corners'),
    /sentinel mismatch/,
  );
});

test('R447: auditImportedFmfRoutine evaluates side-by-side Match and Gap badges from visible attributes only', () => {
  const summary = buildDynamicSetPieceRoutines(SAMPLE_SQUAD);
  const cornerRoutine = summary.routines.find((r) => r.category === 'attacking_corners');
  assert.ok(cornerRoutine);
  const exported = serializeSetPieceRoutineFmf(cornerRoutine, 'AFC Ajax');
  const decoded = parseFmfV8Archive(exported.bytes);

  const strongAudit = auditImportedFmfRoutine(decoded, SAMPLE_SQUAD, exported.filename);
  assert.equal(strongAudit.filename, exported.filename);
  assert.equal(strongAudit.totalSlots, decoded.slots.length);
  assert.ok(strongAudit.matchedCount > 0, 'Expected strong squad to match multiple slots');
  assert.equal(strongAudit.matchedCount + strongAudit.gapCount, strongAudit.totalSlots);

  // Weak squad produces Gap badges
  const weakSquad = [
    makeTestPlayer('w1', 'Youth Player 1', 'D (C)', {
      jumpingReach: 9,
      heading: 9,
      pace: 10,
      acceleration: 10,
      corners: 8,
      crossing: 8,
      passing: 9,
      longShots: 8,
      technique: 9,
    }),
  ];
  const weakAudit = auditImportedFmfRoutine(decoded, weakSquad, exported.filename);
  assert.equal(weakAudit.matchedCount, 0);
  assert.equal(weakAudit.gapCount, weakAudit.totalSlots);
  assert.ok(weakAudit.rows.every((r) => r.status === 'gap'));
});
