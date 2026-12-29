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
  classifyFmfImportError,
  decodeRev60RoutineStream,
  decodeZstdFrame,
  encodeRev60RoutineStream,
  encodeZstdRawFrame,
  expandRev60Slots,
  formatFmfImportError,
  parseAomDetails,
  parseFmfV8Archive,
  serializeSetPiecePackFmf,
  serializeSetPieceRoutineFmf,
  triggerFmfDownload,
} from './fmfSetPieceExporter';
import { buildDynamicSetPieceRoutines } from './fmSyncEngine';
import type { PlayerRecord, SetPieceCategoryKey, SetPieceRoutine } from '../types/fm27';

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

test('R447: decodeZstdFrame rejects omitted-FCS RLE bombs, oversized blocks, and concatenated frames before decompression', () => {
  // Helper to build a 3-byte RFC 8878 block header
  const makeBlockHeader = (isLast: boolean, blockType: number, blockSize: number): Uint8Array => {
    const val = ((blockSize << 3) | ((blockType & 3) << 1) | (isLast ? 1 : 0)) >>> 0;
    return new Uint8Array([val & 0xff, (val >>> 8) & 0xff, (val >>> 16) & 0xff]);
  };

  // 1. Omitted-FCS RLE bomb (fcsFlag = 0, singleSegment = false -> FHD = 0x00, Window_Descriptor = 0x00)
  // 4 RLE blocks * 128 KiB = 512 KiB output in only 22 bytes; rejected against 256 KiB cap before zstdDecompress
  const rleBlocks: Uint8Array[] = [];
  for (let i = 0; i < 4; i += 1) {
    rleBlocks.push(makeBlockHeader(i === 3, 1, 128 * 1024));
    rleBlocks.push(new Uint8Array([0x41]));
  }
  const omittedFcsRleBomb = concatBytes([ZSTD_MAGIC, new Uint8Array([0x00, 0x00]), ...rleBlocks]);
  assert.throws(
    () => decodeZstdFrame(omittedFcsRleBomb, { maxDecompressedBytes: 256 * 1024 }),
    /exceeds 262144 byte limit/,
  );

  // 2. Single block exceeding 128 KiB RFC 8878 block limit
  const oversizedBlockFrame = concatBytes([
    ZSTD_MAGIC,
    new Uint8Array([0x00, 0x00]),
    makeBlockHeader(true, 1, 128 * 1024 + 1),
    new Uint8Array([0x41]),
  ]);
  assert.throws(
    () => decodeZstdFrame(oversizedBlockFrame),
    /block size .* exceeds 131072 byte limit/,
  );

  // 3. Concatenated multi-frame Zstandard payload rejected
  const frameA = encodeZstdRawFrame(new TextEncoder().encode('frame-A'));
  const frameB = encodeZstdRawFrame(new TextEncoder().encode('frame-B'));
  const concatenatedFrames = concatBytes([frameA, frameB]);
  assert.throws(() => decodeZstdFrame(concatenatedFrames), /trailing or concatenated frames/);

  // 4. Trailing bytes after a valid compressed frame rejected
  const compressed = new Uint8Array(
    zstdCompressSync(new TextEncoder().encode('FM27 valid payload'.repeat(10))),
  );
  const withTrailing = concatBytes([compressed, new Uint8Array([0x00])]);
  assert.throws(() => decodeZstdFrame(withTrailing), /trailing or concatenated frames/);

  // 5. Raw/RLE declared FCS smaller than actual raw block output rejected pre-decompression
  const underDeclaredFcs = new Uint8Array(frameA);
  writeUint32LE(underDeclaredFcs, 5, 2); // actual raw block output is 7 bytes
  assert.throws(() => decodeZstdFrame(underDeclaredFcs), /does not match raw\/RLE block output/);
});

test('R447: parseFmfV8Archive probes candidate categories for SET_PIECE_PACK_HANDLER packs starting with direct/indirect/wide free kicks', () => {
  const summary = buildDynamicSetPieceRoutines(SAMPLE_SQUAD);
  const categoriesToProbe: SetPieceCategoryKey[] = [
    'attacking_fk_direct',
    'attacking_fk_wide',
    'attacking_fk_indirect',
    'defending_fk_direct',
    'defending_fk_wide',
    'defending_fk_indirect',
  ];

  for (const cat of categoriesToProbe) {
    const routine = summary.routines.find((r) => r.category === cat);
    assert.ok(routine, `Expected routine for ${cat}`);

    // Pack exported with this routine as the first entry
    const pack = serializeSetPiecePackFmf([routine], 'AFC Ajax');
    const decodedPack = parseFmfV8Archive(pack.bytes);
    assert.equal(decodedPack.isPack, true);
    assert.equal(decodedPack.handler, SET_PIECE_PACK_HANDLER);
    assert.equal(decodedPack.category, cat);
    assert.ok(decodedPack.slots.length > 0);

    // Pack with an unhinted entry filename ("routine-1") so extension probing alone must succeed
    const rev60Data = buildRev60RoutineData(routine, cat);
    const rev60 = encodeRev60RoutineStream(rev60Data);
    const unhintedPack = buildCompressedFmfV8Archive(
      cat,
      'routine-1',
      rev60,
      SET_PIECE_PACK_HANDLER,
    );
    const decodedUnhinted = parseFmfV8Archive(unhintedPack);
    assert.equal(decodedUnhinted.isPack, true);
    assert.equal(decodedUnhinted.extension, SP_CATEGORY_SPECS[cat].extension);
    assert.equal(decodedUnhinted.routine.name, rev60Data.name);
    assert.ok(decodedUnhinted.slots.length > 0);
  }
});

test('R447: inferTaskId prioritizes zonal, long throw, marking, wall, disrupt, and keeper instructions over generic post keywords', () => {
  const routine = {
    id: 'task-id-priority-check',
    category: 'defending_corners' as const,
    name: 'Task ID Priority Check',
    delivery: 'Zonal Mix',
    leftTaker: 'P3',
    rightTaker: 'P3',
    auditNote: 'Task ID priority verification',
    assignments: [
      { code: 'A1', role: 'Aerial Target', player: 'P1', instruction: 'Zonal Mark Near Post' },
      { code: 'A2', role: 'Aerial Target', player: 'P2', instruction: 'Zonal Mark Far Post' },
      {
        code: 'T1',
        role: 'Throw Taker',
        player: 'P3',
        instruction: 'Launch Long Throw (Near Post)',
      },
      {
        code: 'M1',
        role: 'Marker',
        player: 'P4',
        instruction: 'Man Mark Near Post Runner',
      },
      { code: 'W1', role: 'Wall', player: 'P5', instruction: 'Form Wall Near Post' },
      {
        code: 'B1',
        role: 'Box Threat',
        player: 'P6',
        instruction: 'Disrupt Sightline Near Post',
      },
      { code: 'B2', role: 'Box Threat', player: 'P7', instruction: 'Mark Keeper Near Post' },
      { code: 'A3', role: 'Aerial Target', player: 'P8', instruction: 'Attack Near Post' },
      { code: 'A4', role: 'Aerial Target', player: 'P9', instruction: 'Attack Far Post' },
    ],
  };

  const rev60 = buildRev60RoutineData(routine, 'defending_corners');
  // Group 0 (Aerial): Zonal Near (8), Zonal Far (8), Attack Near (1), Attack Far (2)
  assert.deepEqual(rev60.groups[0], [8, 8, 1, 2]);
  // Group 5 (Taker): Launch Long Throw (Near Post) -> 14
  assert.deepEqual(rev60.groups[5], [14]);
  // Group 4 (Marker): Man Mark Near Post Runner -> 9
  assert.deepEqual(rev60.groups[4], [9]);
  // Group 6 (Wall): Form Wall Near Post -> 10
  assert.deepEqual(rev60.groups[6], [10]);
  // Group 1 (Box Threat): Disrupt Sightline Near Post (13), Mark Keeper Near Post (3)
  assert.deepEqual(rev60.groups[1], [13, 3]);
});

test('R447: expandRev60Slots deduplicates priority group IDs and filters out-of-range group IDs', () => {
  const slots = expandRev60Slots({
    category: 'attacking_corners',
    handler: SP_HANDLERS.attacking_corners,
    kind: 5,
    name: 'Duplicate Priority Test',
    swing: 0,
    strategy: 0,
    groups: [[1, 2], [4], [], [6], [], [0], [], []],
    priority: [0, 0, 1, -1, 99, 1, 3, 0],
    backups: [[0, 0], [0], [], [0], [], [0], [], []],
    frequency: 1,
    opaqueFlags: 0,
  });

  // Total tasks across groups: 2 + 1 + 1 + 1 = 5 (no duplicates from repeated priority IDs)
  assert.equal(slots.length, 5);
  assert.deepEqual(
    slots.map((s) => s.slotCode),
    ['A1', 'A2', 'B1', 'D1', 'T1'],
  );
  assert.equal(new Set(slots.map((s) => s.slotCode)).size, slots.length);
});

test('R481: serializeSetPiecePackFmf round-trips shared-extension categories with neutral and conflicting routine IDs', () => {
  const summary = buildDynamicSetPieceRoutines(SAMPLE_SQUAD);
  const cases: Array<{ category: SetPieceCategoryKey; routineId: string }> = [
    { category: 'attacking_fk_indirect', routineId: 'routine-neutral-1' },
    { category: 'attacking_fk_indirect', routineId: 'wide-direct-decoy' },
    { category: 'defending_fk_indirect', routineId: 'routine-neutral-2' },
    { category: 'defending_fk_indirect', routineId: 'wide-direct-decoy' },
    { category: 'attacking_throw_ins', routineId: 'routine-neutral-3' },
    { category: 'attacking_throw_ins', routineId: 'defending-throw-ins-decoy' },
  ];

  for (const { category, routineId } of cases) {
    const baseRoutine = summary.routines.find((r) => r.category === category);
    assert.ok(baseRoutine, `Expected routine for ${category}`);
    const customRoutine = { ...baseRoutine, id: routineId };
    const pack = serializeSetPiecePackFmf([customRoutine], 'AFC Ajax');
    const decoded = parseFmfV8Archive(pack.bytes);
    assert.equal(decoded.isPack, true);
    assert.equal(decoded.handler, SET_PIECE_PACK_HANDLER);
    assert.equal(
      decoded.category,
      category,
      `Expected ${category} to round-trip with routineId="${routineId}"`,
    );
    assert.equal(decoded.extension, SP_CATEGORY_SPECS[category].extension);
  }
});

test('R481: decodeRev60RoutineStream rejects bad magic bytes, duplicate group IDs, and trailing bytes', () => {
  const routine = buildDynamicSetPieceRoutines(SAMPLE_SQUAD).routines.find(
    (r) => r.category === 'attacking_corners',
  );
  assert.ok(routine);
  const rev60 = encodeRev60RoutineStream(buildRev60RoutineData(routine, 'attacking_corners'));

  // 1. Bad 4-byte stream magic at bytes 2-5
  const badMagic = new Uint8Array(rev60);
  badMagic.set(new TextEncoder().encode('XXXX'), 2);
  assert.throws(
    () => decodeRev60RoutineStream(badMagic, 'attacking_corners'),
    /stream magic mismatch/,
  );

  // 2. Duplicate groupId in the 8-group loop
  // attacking_corners has hasSwing=true and hasStrategy=true, so group 0 starts at offset 10
  const dupGroup = new Uint8Array(rev60);
  const group0Len = dupGroup[11];
  const group1Offset = 10 + 2 + group0Len;
  dupGroup[group1Offset] = 0; // duplicate groupId 0
  assert.throws(
    () => decodeRev60RoutineStream(dupGroup, 'attacking_corners'),
    /duplicate group id/,
  );

  // 3. Trailing garbage bytes after the 6-byte trailer
  const withTrailing = concatBytes([rev60, new Uint8Array([0xde, 0xad, 0xbe, 0xef, 0x00])]);
  assert.throws(
    () => decodeRev60RoutineStream(withTrailing, 'attacking_corners'),
    /unexpected trailing bytes/,
  );
});

/**
 * Helper to build a multi-entry FMF v8 pack archive with arbitrary raw entry payloads
 * (used to test partial pack decode failures alongside valid routines).
 */
function buildMultiEntryPackArchive(
  packTitle: string,
  entries: Array<{ name: string; extension: string; payloadBytes: Uint8Array }>,
): Uint8Array {
  const detailsBytes = buildAomDetails(
    SET_PIECE_PACK_HANDLER,
    packTitle,
    `${entries.length} test entries`,
  );
  const chunks = entries.map((e) => new Uint8Array(zstdCompressSync(e.payloadBytes)));
  const detailsChunk = new Uint8Array(zstdCompressSync(detailsBytes));

  const encodeEntry = (name: string, ext: string, offset: number, stored: number, raw: number) => {
    const meta = new Uint8Array(40);
    writeUint64LE(meta, 0, offset);
    writeUint64LE(meta, 8, stored);
    writeUint64LE(meta, 16, raw);
    writeUint64LE(meta, 24, 1_700_000_000);
    writeUint64LE(meta, 32, 1_700_000_000);
    return concatBytes([encodeLpString(name), encodeLpString(ext), meta]);
  };

  let offset = 0;
  const encodedRootEntries: Uint8Array[] = [];
  for (let i = 0; i < entries.length; i += 1) {
    const chunk = chunks[i];
    encodedRootEntries.push(
      encodeEntry(
        entries[i].name,
        entries[i].extension,
        offset,
        chunk.byteLength,
        entries[i].payloadBytes.byteLength,
      ),
    );
    offset += chunk.byteLength;
  }

  const rootCount = new Uint8Array(4);
  writeUint32LE(rootCount, 0, entries.length);
  const one = new Uint8Array(4);
  writeUint32LE(one, 0, 1);
  const zero = new Uint8Array(4);

  const toc = concatBytes([
    encodeLpString(packTitle),
    rootCount,
    ...encodedRootEntries,
    one,
    encodeLpString('_data'),
    one,
    encodeEntry('details', '.aom', offset, detailsChunk.byteLength, detailsBytes.byteLength),
    zero,
  ]);

  const body = concatBytes([...chunks, detailsChunk]);
  const compressedToc = new Uint8Array(zstdCompressSync(toc));

  const dirPointer = new Uint8Array(17);
  writeUint64LE(dirPointer, 0, 17 + body.byteLength);
  writeUint64LE(dirPointer, 8, 17);
  dirPointer[16] = 3;

  return concatBytes([FMF_V8_HEADER, dirPointer, body, FMF_V8_HEADER, compressedToc]);
}

test('R498: parseFmfV8Archive and auditImportedFmfRoutine decode and audit all pack routines with zero dropped entries', () => {
  const summary = buildDynamicSetPieceRoutines(SAMPLE_SQUAD);
  const pack = serializeSetPiecePackFmf(summary.routines, 'AFC Ajax');
  const parsed = parseFmfV8Archive(pack.bytes);

  assert.equal(parsed.isPack, true);
  assert.equal(parsed.entryCount, summary.routines.length);
  assert.equal(parsed.routines.length, summary.routines.length);
  assert.equal(parsed.entryErrors.length, 0);

  const decodedCategories = new Set(parsed.routines.map((r) => r.category));
  assert.equal(decodedCategories.size, 10);

  const audited = auditImportedFmfRoutine(parsed, SAMPLE_SQUAD, pack.filename);
  assert.equal(audited.routines.length, summary.routines.length);
  assert.equal(audited.entryErrors.length, 0);
  assert.equal(
    audited.totalPackSlots,
    audited.routines.reduce((sum, r) => sum + r.totalSlots, 0),
  );
  assert.equal(audited.totalMatchedCount + audited.totalGapCount, audited.totalPackSlots);

  // Verify no player is assigned twice within any routine in the pack
  for (const routineAudit of audited.routines) {
    const assigned = routineAudit.rows
      .map((row) => row.specialistName)
      .filter((name) => name !== 'Unassigned');
    assert.equal(
      new Set(assigned).size,
      assigned.length,
      `Expected unique player assignment inside ${routineAudit.category}`,
    );
  }
});

test('R498: parseFmfV8Archive records per-entry decode errors for partial pack failures without dropping valid routines', () => {
  const summary = buildDynamicSetPieceRoutines(SAMPLE_SQUAD);
  const attackCorner = summary.routines.find((r) => r.category === 'attacking_corners');
  const defendCorner = summary.routines.find((r) => r.category === 'defending_corners');
  assert.ok(attackCorner && defendCorner);

  const validAttackBytes = encodeRev60RoutineStream(
    buildRev60RoutineData(attackCorner, 'attacking_corners'),
  );
  const validDefendBytes = encodeRev60RoutineStream(
    buildRev60RoutineData(defendCorner, 'defending_corners'),
  );
  const corruptedBytes = new Uint8Array(24).fill(0xab);

  const partialPack = buildMultiEntryPackArchive('Partial Pack', [
    { name: '01-attacking-corners', extension: '.acspr', payloadBytes: validAttackBytes },
    { name: '02-broken-entry', extension: '.afkspr', payloadBytes: corruptedBytes },
    { name: '03-defending-corners', extension: '.dcspr', payloadBytes: validDefendBytes },
  ]);

  const parsed = parseFmfV8Archive(partialPack);
  assert.equal(parsed.isPack, true);
  assert.equal(parsed.entryCount, 3);
  assert.equal(parsed.routines.length, 2);
  assert.equal(parsed.entryErrors.length, 1);
  assert.equal(parsed.entryErrors[0].entryName, '02-broken-entry');
  assert.equal(parsed.entryErrors[0].extension, '.afkspr');
  assert.doesNotMatch(parsed.entryErrors[0].message, /rev-60|zstd|zstandard|_data\/details\.aom/i);

  const audited = auditImportedFmfRoutine(parsed, SAMPLE_SQUAD, 'partial-pack.fmf');
  assert.equal(audited.routines.length, 2);
  assert.equal(audited.entryErrors.length, 1);

  // If every entry in a pack fails, parseFmfV8Archive still throws
  const allBrokenPack = buildMultiEntryPackArchive('All Broken Pack', [
    { name: '01-broken', extension: '.acspr', payloadBytes: corruptedBytes },
    { name: '02-broken', extension: '.dcspr', payloadBytes: corruptedBytes },
  ]);
  assert.throws(() => parseFmfV8Archive(allBrokenPack));
});

test('R498: auditImportedFmfRoutine enforces unique player assignment across shared specialist pools and marks shortages as gaps', () => {
  // Construct a routine that requests multiple slots from shared pools:
  // groups 0 & 6 share aerialThreats, groups 3 & 7 share recoveryDefenders
  const sharedPoolRoutine = {
    category: 'attacking_corners' as const,
    handler: SP_HANDLERS.attacking_corners,
    kind: 5,
    name: 'Shared Pool Stress Routine',
    swing: 0,
    strategy: 0,
    groups: [
      [1, 2, 1], // group 0: 3 aerialThreats
      [],
      [],
      [6, 7], // group 3: 2 recoveryDefenders
      [],
      [],
      [10, 10], // group 6: 2 more aerialThreats (shares pool with group 0)
      [6], // group 7: 1 more recoveryDefender (shares pool with group 3)
    ],
    priority: [0, 6, 3, 7],
    backups: [[0, 0, 0], [], [], [0, 0], [], [], [0, 0], [0]],
    frequency: 1,
    opaqueFlags: 0,
  };

  const rev60Stream = encodeRev60RoutineStream(sharedPoolRoutine);
  const archiveBytes = buildCompressedFmfV8Archive(
    'attacking_corners',
    'Shared Pool Stress Routine',
    rev60Stream,
  );
  const decoded = parseFmfV8Archive(archiveBytes);

  // 4-player squad: 3 top aerial threats + 1 recovery defender (also in aerialThreats[3])
  // Across 8 total slots (5 aerial across groups 0 & 6, 3 recovery across groups 3 & 7),
  // only 4 unique players can ever be assigned and every remaining slot must be a shortage gap.
  const thinSquad = [
    makeTestPlayer('p1', 'Tall Defender', 'D (C)', {
      jumpingReach: 18,
      heading: 17,
      pace: 14,
      acceleration: 14,
    }),
    makeTestPlayer('p2', 'Target Striker', 'ST (C)', {
      jumpingReach: 17,
      heading: 16,
      pace: 14,
      acceleration: 14,
    }),
    makeTestPlayer('p3', 'Box Midfielder', 'M (C)', {
      jumpingReach: 16,
      heading: 15,
      pace: 15,
      acceleration: 15,
    }),
    makeTestPlayer('p4', 'Quick Fullback', 'D (R)', {
      jumpingReach: 14,
      heading: 14,
      pace: 17,
      acceleration: 17,
    }),
  ];

  const audit = auditImportedFmfRoutine(decoded, thinSquad, 'shared-pool.acspr');
  assert.equal(audit.totalSlots, 8);

  const assignedNames = audit.rows
    .map((r) => r.specialistName)
    .filter((name) => name !== 'Unassigned');
  assert.equal(assignedNames.length, 4, 'Only 4 unique players exist in the thin squad');
  assert.equal(new Set(assignedNames).size, 4, 'No player may appear in two slots');

  const unassignedRows = audit.rows.filter((r) => r.specialistName === 'Unassigned');
  assert.equal(unassignedRows.length, 4);
  assert.ok(unassignedRows.every((r) => r.status === 'gap'));
  assert.ok(unassignedRows.every((r) => /already assigned/i.test(r.fitReason)));
});

test('R498: formatFmfImportError maps raw parser, Zstandard, and metadata errors to plain English', () => {
  const cases: Array<{ input: unknown; expectedPattern: RegExp }> = [
    {
      input: new Error('Invalid FMF v8 archive: magic mismatch'),
      expectedPattern: /not a recognised FM27 set-piece routine/i,
    },
    {
      input: new Error('Invalid Zstandard frame: magic mismatch'),
      expectedPattern: /compressed data is damaged/i,
    },
    {
      input: new Error('Unsupported FMF version: 7'),
      expectedPattern: /unsupported Football Manager format version/i,
    },
    {
      input: new Error('Unsupported set-piece stream revision: 59 (expected 60)'),
      expectedPattern: /unsupported Football Manager format version/i,
    },
    {
      input: new Error('Unsupported FMF routine handler: UNKNOWN_HANDLER'),
      expectedPattern: /not a supported set-piece routine or pack/i,
    },
    {
      input: new Error('Invalid FMF v8 archive: missing _data/details.aom metadata'),
      expectedPattern: /missing required Football Manager set-piece details/i,
    },
    {
      input: new Error('Invalid FMF v8 archive: no set-piece routine payload found'),
      expectedPattern: /No set-piece routines were found/i,
    },
    {
      input: new Error('Invalid FMF binary stream: truncated string length'),
      expectedPattern: /incomplete or corrupted/i,
    },
    {
      input: new Error('Invalid FMF v8 archive: file size exceeds 4 MiB limit'),
      expectedPattern: /too large to import/i,
    },
    {
      input: new Error('Unexpected internal failure xyz'),
      expectedPattern: /Could not read this set-piece file/i,
    },
    {
      input: null,
      expectedPattern: /Could not read this set-piece file/i,
    },
  ];

  for (const { input, expectedPattern } of cases) {
    const formatted = formatFmfImportError(input);
    assert.match(formatted, expectedPattern);
    assert.doesNotMatch(
      formatted,
      /Zstandard|zstd|_data\/details\.aom|rev-60|FMF v8|magic mismatch|UNKNOWN_HANDLER/i,
    );
  }
});

test('R558: round-tripping 11-routine pack on a healthy 25-man squad (2 GKs + 23 outfielders) produces zero Squad depth shortage rows', () => {
  const fullSquad: PlayerRecord[] = [
    makeTestPlayer('gk1', 'Keeper Alpha', 'GK', { jumpingReach: 16, heading: 14 }),
    makeTestPlayer('gk2', 'Keeper Beta', 'GK', { jumpingReach: 15, heading: 13 }),
  ];

  const positions = ['D (C)', 'D (L)', 'D (R)', 'DM', 'M (C)', 'AM (L)', 'AM (R)', 'ST (C)'];
  for (let i = 1; i <= 23; i += 1) {
    const pos = positions[(i - 1) % positions.length];
    const base = 11 + (i % 7);
    const p = makeTestPlayer(`out-${i}`, `Outfield Player ${String(i).padStart(2, '0')}`, pos, {
      pace: base,
      acceleration: base,
      jumpingReach: base,
      heading: base,
      bravery: base,
      corners: base,
      crossing: base,
      technique: base,
      passing: base,
      tackling: base,
      decisions: base,
      positioning: base,
      marking: base,
      freeKicks: base,
      longShots: base,
      composure: base,
      longThrows: base,
      strength: base,
      balance: base,
      finishing: base,
      firstTouch: base,
      offTheBall: base,
      penalties: base,
    });
    p.preferredFoot = i % 3 === 0 ? 'Left' : 'Right';
    fullSquad.push(p);
  }

  const summary = buildDynamicSetPieceRoutines(fullSquad);
  assert.equal(summary.routines.length, 11);

  const pack = serializeSetPiecePackFmf(summary.routines, 'Full Squad FC');
  const parsed = parseFmfV8Archive(pack.bytes);
  const audited = auditImportedFmfRoutine(parsed, fullSquad, pack.filename);

  assert.equal(audited.routines.length, 11);
  for (const routineAudit of audited.routines) {
    assert.ok(routineAudit.totalSlots > 0, `Expected > 0 slots in ${routineAudit.title}`);
    const shortages = routineAudit.rows.filter(
      (r) => r.visibleMetrics === 'Squad depth shortage' || r.specialistName === 'Unassigned',
    );
    assert.equal(
      shortages.length,
      0,
      `Expected zero depth shortages in ${routineAudit.title}, got ${shortages.length}`,
    );
    const names = routineAudit.rows.map((r) => r.specialistName);
    assert.equal(
      new Set(names).size,
      routineAudit.totalSlots,
      `Expected ${routineAudit.totalSlots} unique players in ${routineAudit.title}`,
    );
    assert.ok(
      names.every((n) => n !== 'Keeper Alpha' && n !== 'Keeper Beta'),
      'Goalkeepers must never be assigned to outfield set-piece slots',
    );
  }
});

test('R558: auditImportedFmfRoutine excludes GK and injured striker on a thin 5-outfielder squad', () => {
  const gk = makeTestPlayer('gk1', 'Giant Keeper', 'GK', {
    jumpingReach: 20,
    heading: 20,
    pace: 20,
    acceleration: 20,
    marking: 20,
    positioning: 20,
    corners: 20,
    crossing: 20,
    freeKicks: 20,
    longThrows: 20,
  });
  const injured = makeTestPlayer('inj1', 'Injured Striker', 'ST (C)', {
    jumpingReach: 20,
    heading: 20,
    pace: 20,
    acceleration: 20,
    marking: 20,
    positioning: 20,
    corners: 20,
    crossing: 20,
    freeKicks: 20,
    longThrows: 20,
  });
  injured.status = 'Injured';

  const healthyOutfield = [
    makeTestPlayer('h1', 'Healthy One', 'D (C)', {
      jumpingReach: 16,
      heading: 15,
      marking: 15,
      positioning: 15,
    }),
    makeTestPlayer('h2', 'Healthy Two', 'D (L)', {
      pace: 16,
      acceleration: 16,
      crossing: 15,
      corners: 15,
    }),
    makeTestPlayer('h3', 'Healthy Three', 'M (C)', {
      passing: 16,
      technique: 16,
      longShots: 15,
      freeKicks: 15,
    }),
    makeTestPlayer('h4', 'Healthy Four', 'D (R)', {
      pace: 15,
      acceleration: 15,
      longThrows: 15,
      strength: 15,
    }),
    makeTestPlayer('h5', 'Healthy Five', 'ST (C)', {
      jumpingReach: 15,
      heading: 15,
      finishing: 16,
    }),
  ];

  const squad = [gk, injured, ...healthyOutfield];
  const summary = buildDynamicSetPieceRoutines(squad);
  const pack = serializeSetPiecePackFmf(summary.routines, 'Thin Squad FC');
  const parsed = parseFmfV8Archive(pack.bytes);
  const audited = auditImportedFmfRoutine(parsed, squad, pack.filename);

  for (const routineAudit of audited.routines) {
    const assigned = routineAudit.rows
      .map((r) => r.specialistName)
      .filter((name) => name !== 'Unassigned');
    assert.equal(
      assigned.length,
      5,
      `Expected all 5 healthy outfielders assigned in ${routineAudit.title}`,
    );
    assert.equal(new Set(assigned).size, 5, 'No duplicate assignments allowed');
    assert.ok(
      assigned.every((name) => name !== 'Giant Keeper' && name !== 'Injured Striker'),
      'GK and injured striker must never appear in audited routine slots',
    );
    const unassigned = routineAudit.rows.filter((r) => r.specialistName === 'Unassigned');
    assert.equal(
      unassigned.length,
      routineAudit.totalSlots - 5,
      'Remaining slots beyond 5 outfielders must report a real shortage',
    );
    assert.ok(
      unassigned.every((r) => r.status === 'gap' && r.visibleMetrics === 'Squad depth shortage'),
    );
  }
});

test('R558: auditImportedFmfRoutine marks unencoded players as missing-attribute gaps instead of evaluating fabricated 10 averages', () => {
  const makeZeroPlayer = (id: string, name: string, position: string): PlayerRecord =>
    makeTestPlayer(id, name, position, {
      pace: 0,
      acceleration: 0,
      stamina: 0,
      jumpingReach: 0,
      determination: 0,
      passing: 0,
      finishing: 0,
      tackling: 0,
      firstTouch: 0,
      decisions: 0,
      workRate: 0,
      offTheBall: 0,
      heading: 0,
      bravery: 0,
      corners: 0,
      crossing: 0,
      technique: 0,
      positioning: 0,
      marking: 0,
      freeKicks: 0,
      longShots: 0,
      composure: 0,
      longThrows: 0,
      strength: 0,
      balance: 0,
      penalties: 0,
    });

  // 10 unencoded healthy outfielders so every slot group (0, 1, 2, 3, 4, 5, 6, 7) is exercised
  const unencodedSquad = Array.from({ length: 10 }, (_, idx) =>
    makeZeroPlayer(`u${idx + 1}`, `Unencoded Outfield ${idx + 1}`, 'M (C)'),
  );

  const summary = buildDynamicSetPieceRoutines(unencodedSquad);
  const pack = serializeSetPiecePackFmf(summary.routines, 'Unencoded FC');
  const parsed = parseFmfV8Archive(pack.bytes);
  const audited = auditImportedFmfRoutine(parsed, unencodedSquad, pack.filename);

  assert.equal(audited.totalMatchedCount, 0, 'Unencoded players must never evaluate as matches');
  for (const routineAudit of audited.routines) {
    for (const row of routineAudit.rows) {
      assert.equal(row.status, 'gap');
      assert.match(row.fitReason, /^Missing decoded /);
      assert.match(row.visibleMetrics, /--/);
      assert.doesNotMatch(row.visibleMetrics, /\b10\b/);
    }
  }
});

test('R560: auditImportedFmfRoutine excludes trialists from all audited set-piece slots', () => {
  const clubSquad: PlayerRecord[] = [
    makeTestPlayer('c1', 'Club One', 'D (C)', {
      jumpingReach: 14,
      heading: 14,
      marking: 14,
      positioning: 14,
    }),
    makeTestPlayer('c2', 'Club Two', 'D (L)', {
      corners: 13,
      crossing: 13,
      technique: 13,
      freeKicks: 13,
    }),
    makeTestPlayer('c3', 'Club Three', 'M (C)', {
      pace: 14,
      acceleration: 14,
      tackling: 13,
      decisions: 13,
    }),
    makeTestPlayer('c4', 'Club Four', 'ST (C)', {
      finishing: 14,
      offTheBall: 14,
      firstTouch: 13,
      passing: 13,
    }),
  ];
  const trialist: PlayerRecord = {
    ...makeTestPlayer('t1', 'Trialist Ace', 'ST (C)', {
      pace: 20,
      acceleration: 20,
      jumpingReach: 20,
      heading: 20,
      bravery: 20,
      corners: 20,
      crossing: 20,
      technique: 20,
      freeKicks: 20,
      longShots: 20,
      longThrows: 20,
      marking: 20,
      positioning: 20,
      penalties: 20,
    }),
    onTrial: true,
  };

  const summary = buildDynamicSetPieceRoutines(clubSquad);
  const pack = serializeSetPiecePackFmf(summary.routines, 'Audit FC');
  const parsed = parseFmfV8Archive(pack.bytes);
  const audited = auditImportedFmfRoutine(parsed, [...clubSquad, trialist], pack.filename);

  assert.doesNotMatch(JSON.stringify(audited), /Trialist Ace/);
});

test('R589: decodeZstdFrame rejects reserved header bits, truncated headers/blocks, 8-byte FCS, reserved block type 3, truncated checksums, and corrupt compressed payloads', () => {
  const withMagic = (rest: number[]): Uint8Array => new Uint8Array([...ZSTD_MAGIC, ...rest]);

  // 1. Reserved header bit set (bit 3 = 0x08)
  assert.throws(
    () => decodeZstdFrame(withMagic([0x28, 0x00, 0x01, 0x00, 0x00])),
    /reserved header bit set/i,
  );

  // 2. Truncated header or block (headerPos + fcsSize + 3 > byteLength)
  // singleSegment=1, fcsFlag=2 (4-byte FCS) -> headerPos=5, fcsSize=4, needs >= 12 bytes
  assert.throws(
    () => decodeZstdFrame(withMagic([0xa0, 0x01, 0x00, 0x00])),
    /truncated header or block/i,
  );

  // 3. 8-byte FCS (fcsFlag=3 -> 0xc0 | singleSegment 0x20 = 0xe0)
  // Valid 8-byte FCS = 2 bytes with 1 raw block of 2 bytes (isLast=1, type=0, size=2 -> (2<<3)|1 = 0x11)
  const valid8ByteFcs = withMagic([
    0xe0, // fcsFlag=3 (8-byte FCS), singleSegment=1
    0x02,
    0x00,
    0x00,
    0x00,
    0x00,
    0x00,
    0x00,
    0x00, // 8-byte LE FCS = 2
    0x11,
    0x00,
    0x00, // raw block, isLast=1, size=2
    0x41,
    0x42, // 'AB'
  ]);
  assert.deepEqual(decodeZstdFrame(valid8ByteFcs), new Uint8Array([0x41, 0x42]));

  // 8-byte FCS exceeding maxDecompressedBytes
  assert.throws(
    () => decodeZstdFrame(valid8ByteFcs, { maxDecompressedBytes: 1 }),
    /declared content size 2 exceeds 1 byte limit/i,
  );

  // 4. Truncated second block header in multi-block frame
  // Non-last raw block of 0 bytes (isLast=0, type=0, size=0 -> 0x00,0x00,0x00) followed by 1 stray byte
  assert.throws(
    () =>
      decodeZstdFrame(
        withMagic([
          0x20, // singleSegment=1, fcsFlag=0 (1-byte FCS)
          0x00, // FCS = 0
          0x00,
          0x00,
          0x00, // block 1: isLast=0, raw, size=0
          0x01, // truncated block 2 header (< 3 bytes)
        ]),
      ),
    /truncated block header/i,
  );

  // 5. Reserved block type 3 (bits 1..2 = 0b11 -> 0x06, isLast=1 -> 0x07)
  assert.throws(
    () => decodeZstdFrame(withMagic([0x20, 0x00, 0x07, 0x00, 0x00])),
    /reserved block type 3/i,
  );

  // 6. Truncated raw block payload (size=4 -> (4<<3)|1 = 0x21, only 2 bytes present)
  assert.throws(
    () => decodeZstdFrame(withMagic([0x20, 0x04, 0x21, 0x00, 0x00, 0xaa, 0xbb])),
    /truncated raw block payload/i,
  );

  // 7. Truncated RLE block payload (type=1 -> 0x02, isLast=1 -> 0x03, size=2 -> 0x13, 0 payload bytes)
  assert.throws(
    () => decodeZstdFrame(withMagic([0x20, 0x02, 0x13, 0x00, 0x00])),
    /truncated block payload/i,
  );

  // 8. Truncated content checksum (hasChecksum bit 2 = 0x04 -> fhd=0x24, 1-byte FCS=1, raw 1 byte, only 2 checksum bytes)
  assert.throws(
    () =>
      decodeZstdFrame(
        withMagic([
          0x24, // singleSegment=1, hasChecksum=1, fcsFlag=0 (1-byte FCS)
          0x01, // FCS = 1
          0x09,
          0x00,
          0x00, // raw block, isLast=1, size=1
          0x41, // payload
          0xde,
          0xad, // only 2 of 4 checksum bytes
        ]),
      ),
    /truncated content checksum/i,
  );

  // 9. zstdDecompress error path: valid header + compressed block (type=2) with corrupt bitstream
  // blockType=2 (0x04), isLast=1 (0x01), size=4 (0x20) -> 0x25, 0x00, 0x00
  assert.throws(
    () =>
      decodeZstdFrame(
        withMagic([
          0x20, // singleSegment=1, 1-byte FCS
          0x04, // declared FCS = 4
          0x25,
          0x00,
          0x00, // compressed block, isLast=1, size=4
          0xff,
          0xff,
          0xff,
          0xff, // invalid zstd compressed block payload
        ]),
      ),
    /Invalid Zstandard frame:/i,
  );

  // 10. Non-single-segment frame with Window_Descriptor + dictIdFlag=1 (1-byte dictId)
  // fhd = 0x01 (singleSegment=0, fcsFlag=0 -> fcsSize=0, dictIdFlag=1), windowDesc=0x00, dictId=0x01
  // followed by corrupt compressed block -> exercises !singleSegment & dictIdSizes[1]
  assert.throws(
    () =>
      decodeZstdFrame(
        withMagic([
          0x01, // non-single-segment, dictIdFlag=1, no FCS
          0x00, // Window_Descriptor
          0x01, // 1-byte Dict_ID
          0x25,
          0x00,
          0x00, // compressed block, isLast=1, size=4
          0xff,
          0xff,
          0xff,
          0xff,
        ]),
      ),
    /Invalid Zstandard frame:/i,
  );
});

test('R589: decodeRev60RoutineStream rejects truncated streams, bad group IDs, duplicate groups, invalid counts, and truncated trailers', () => {
  const validRoutine = buildRev60RoutineData(
    buildDynamicSetPieceRoutines([makeTestPlayer('p1', 'Tester', 'MC')]).routines[0],
  );
  const validBytes = encodeRev60RoutineStream(validRoutine);
  const category: SetPieceCategoryKey = validRoutine.category;

  // 1. Too short (< 16 bytes)
  assert.throws(() => decodeRev60RoutineStream(validBytes.subarray(0, 12), category), /too short/i);

  // 2. Prefix mismatch
  const badPrefix = new Uint8Array(validBytes);
  badPrefix[0] = 0x02;
  assert.throws(() => decodeRev60RoutineStream(badPrefix, category), /stream prefix mismatch/i);

  // 3. Magic mismatch
  const badMagic = new Uint8Array(validBytes);
  badMagic[2] ^= 0xff;
  assert.throws(() => decodeRev60RoutineStream(badMagic, category), /stream magic mismatch/i);

  // 4. Unsupported revision
  const badRev = new Uint8Array(validBytes);
  badRev[6] = 59;
  assert.throws(
    () => decodeRev60RoutineStream(badRev, category),
    /Unsupported set-piece stream revision/i,
  );

  // Build helper for custom body after 8-byte header + optional swing/strategy
  const spec = SP_CATEGORY_SPECS[category];
  const headerLen = 8 + (spec.hasSwing ? 1 : 0) + (spec.hasStrategy ? 1 : 0);
  const prefix = validBytes.subarray(0, headerLen);
  const makeStream = (body: number[]): Uint8Array => {
    const out = new Uint8Array(prefix.length + body.length);
    out.set(prefix, 0);
    out.set(body, prefix.length);
    return out;
  };

  // 5. Truncated group header (body has only 5 groups of 0 tasks, padded to >=16 total bytes)
  // Wait: 10 header + 6 bytes = 16 bytes -> group 0..2 ok (6 bytes), group 3 truncated!
  assert.throws(
    () => decodeRev60RoutineStream(makeStream([0, 0, 1, 0, 2, 0]), category),
    /truncated group 3 header/i,
  );

  // 6. Out-of-range group ID (>= 6)
  assert.throws(
    () => decodeRev60RoutineStream(makeStream([9, 0, 1, 0, 2, 0, 3, 0, 4, 0, 5, 0]), category),
    /out-of-range group id 9/i,
  );

  // 7. Duplicate group ID
  assert.throws(
    () => decodeRev60RoutineStream(makeStream([0, 0, 0, 0, 2, 0, 3, 0, 4, 0, 5, 0]), category),
    /duplicate group id 0/i,
  );

  // 8. Invalid group count (> 16)
  assert.throws(
    () => decodeRev60RoutineStream(makeStream([0, 17, 1, 0, 2, 0, 3, 0, 4, 0, 5, 0]), category),
    /invalid group 0 length 17/i,
  );

  // 9. Truncated priority length (ends right after 8 empty groups 0..7)
  const eightEmptyGroups = [0, 0, 1, 0, 2, 0, 3, 0, 4, 0, 5, 0, 6, 0, 7, 0];
  assert.throws(
    () => decodeRev60RoutineStream(makeStream(eightEmptyGroups), category),
    /truncated priority length/i,
  );

  // 10. Truncated priority list (priorityLen=9 > REV60_GROUP_COUNT=8)
  assert.throws(
    () => decodeRev60RoutineStream(makeStream([...eightEmptyGroups, 9]), category),
    /truncated priority list/i,
  );

  // 11. Truncated backups length (ends right after priority list)
  assert.throws(
    () => decodeRev60RoutineStream(makeStream([...eightEmptyGroups, 0]), category),
    /truncated backups length/i,
  );

  // 12. Truncated backups list (backupCount=2 -> needs 6 bytes, only 2 present)
  assert.throws(
    () => decodeRev60RoutineStream(makeStream([...eightEmptyGroups, 0, 2, 0, 0]), category),
    /truncated backups list/i,
  );

  // 13. Truncated trailer (valid empty name [0,0,0,0] followed by only 3 trailer bytes instead of 6)
  assert.throws(
    () =>
      decodeRev60RoutineStream(
        makeStream([...eightEmptyGroups, 0, 0, 0, 0, 0, 0, 1, 2, 3]),
        category,
      ),
    /truncated trailer/i,
  );
});

test('R589: auditImportedFmfRoutine covers defensive-marker exhaustion, long-throw exhaustion, missing corners/crossing, and empty pools', () => {
  // Empty outfield squad (only GK) exercises "No marker", "No delivery specialist", "No technical specialist"
  const gkOnly = [makeTestPlayer('gk-only', 'Solo Keeper', 'GK')];
  const fullSquadSeed = [
    makeTestPlayer('s1', 'Seed One', 'D (C)'),
    makeTestPlayer('s2', 'Seed Two', 'M (C)'),
  ];
  const routines = buildDynamicSetPieceRoutines(fullSquadSeed).routines;
  const pack = serializeSetPiecePackFmf(routines, 'Shortage FC');
  const parsedPack = parseFmfV8Archive(pack.bytes);

  const emptyAudit = auditImportedFmfRoutine(parsedPack, gkOnly, pack.filename);
  const allEmptyRows = emptyAudit.routines.flatMap((r) => r.rows);
  assert.ok(allEmptyRows.some((r) => r.visibleMetrics === 'No marker'));
  assert.ok(allEmptyRows.some((r) => r.visibleMetrics === 'No delivery specialist'));
  assert.ok(allEmptyRows.some((r) => r.visibleMetrics === 'No technical specialist'));

  // Missing corners / crossing attributes on delivery taker & low-rating gaps on markers/long-throwers
  const weakAndMissingSquad = [
    makeTestPlayer('w1', 'Weak Marker', 'D (C)', {
      marking: 10,
      positioning: 10,
      jumpingReach: 10,
      heading: 10,
      pace: 10,
      acceleration: 10,
      corners: 0,
      crossing: 0,
      longThrows: 10,
      strength: 10,
      longShots: 10,
      technique: 10,
      freeKicks: 10,
      passing: 10,
    }),
  ];
  const weakAudit = auditImportedFmfRoutine(parsedPack, weakAndMissingSquad, pack.filename);
  const weakRows = weakAudit.routines.flatMap((r) => r.rows);
  assert.ok(
    weakRows.some((r) => r.fitReason.includes('already assigned to other slots in this routine')),
    'Expected exhausted pool shortage rows',
  );

  // Isolated attacking corner routine with only group 5 (delivery taker) so our lone player with
  // missing corners/crossing is selected for group 5 and triggers the Cor/Cro missing-attribute gap
  const deliveryOnlyRoutine = buildRev60RoutineData(
    routines.find((r) => r.category === 'attacking_corners')!,
  );
  deliveryOnlyRoutine.groups = [[], [], [], [], [], [1], [], []];
  deliveryOnlyRoutine.backups = deliveryOnlyRoutine.groups.map((g) => g.map(() => 0));
  const decodedDeliveryOnly = decodeRev60RoutineStream(
    encodeRev60RoutineStream(deliveryOnlyRoutine),
    'attacking_corners',
  );
  const baseCornerEntry = parsedPack.routines.find((r) => r.category === 'attacking_corners')!;
  const missingDeliveryAudit = auditImportedFmfRoutine(
    {
      ...parsedPack,
      routines: [
        {
          ...baseCornerEntry,
          routine: decodedDeliveryOnly,
          slots: expandRev60Slots(decodedDeliveryOnly),
        },
      ],
    },
    weakAndMissingSquad,
    'delivery-only.fmf',
  );
  assert.ok(
    missingDeliveryAudit.routines[0]?.rows.some((r) =>
      r.fitReason.includes('Missing decoded delivery attributes (Cor/Cro)'),
    ),
    'Expected missing Cor/Cro delivery attribute gap',
  );

  // Craft a throw-in routine with 2 long-thrower slots (group 5) and a 1-player squad with a strong long thrower
  // so slot 1 takes the lone long-thrower and slot 2 hits long-throw exhaustedPool!
  const throwInRoutine = buildRev60RoutineData(
    routines.find((r) => r.category === 'attacking_throw_ins')!,
  );
  throwInRoutine.groups[5] = [1, 1]; // two group-5 taker slots
  throwInRoutine.groups[4] = [1, 1]; // two group-4 defensive marker slots
  const customThrowBytes = encodeRev60RoutineStream(throwInRoutine);
  const decodedThrow = decodeRev60RoutineStream(customThrowBytes, 'attacking_throw_ins');
  const singleLongThrower = [
    makeTestPlayer('lt1', 'Rory Delap', 'D (R)', {
      longThrows: 18,
      strength: 16,
      marking: 15,
      positioning: 15,
      corners: 12,
      crossing: 12,
    }),
  ];
  const baseThrowEntry = parsedPack.routines.find((r) => r.category === 'attacking_throw_ins')!;
  const throwAudit = auditImportedFmfRoutine(
    {
      ...parsedPack,
      routines: [
        {
          ...baseThrowEntry,
          routine: decodedThrow,
          slots: expandRev60Slots(decodedThrow),
        },
      ],
    },
    singleLongThrower,
    'custom-throw.fmf',
  );
  const throwRows = throwAudit.routines[0]?.rows ?? [];
  assert.ok(
    throwRows.some((r) =>
      r.fitReason.includes('All eligible long-throw specialists are already assigned'),
    ),
    'Expected long-throw specialist pool exhaustion',
  );
  assert.ok(
    throwRows.some((r) =>
      r.fitReason.includes('All eligible defensive markers are already assigned'),
    ),
    'Expected defensive marker pool exhaustion',
  );
});

test('R718: buildRev60RoutineData and encodeRev60RoutineStream round-trip custom frequencyWeight, swing, strategy, roleGroupPriority, and non-zero backup triples', () => {
  const { routines } = buildDynamicSetPieceRoutines(SAMPLE_SQUAD);
  const baseCorner = routines.find((r) => r.category === 'attacking_corners')!;

  const customCorner: SetPieceRoutine = {
    ...baseCorner,
    id: 'attacking-corners-custom-v2',
    name: 'Near Post Overload v2',
    frequencyWeight: 8, // More Often -> Rev-60 byte 2
    swing: 1, // Outswinger
    strategy: 2, // Far Post
    roleGroupPriority: [1, 0, 2, 3, 4, 5, 6, 7],
    assignments: [
      {
        code: 'A1',
        role: 'Aerial Threat #1',
        player: 'Josip Sutalo',
        instruction: 'Attack Near Post',
        groupId: 0,
        taskId: 4,
        backupTaskId: 6,
        backupInstruction: 'Attack Penalty Spot',
      },
      {
        code: 'A2',
        role: 'Aerial Threat #2',
        player: 'Youri Baas',
        instruction: 'Attack Far Post',
        groupId: 0,
        taskId: 5,
        backupTaskId: 0,
        backupInstruction: 'None (use main)',
      },
      {
        code: 'B1',
        role: 'Box Threat #1',
        player: 'Brian Brobbey',
        instruction: 'Lurk Outside Area',
        groupId: 1,
        taskId: 8,
        backupTaskId: 12,
        backupInstruction: 'Stay Back',
      },
    ],
  };

  // Direct Rev-60 stream round-trip
  const rev60 = buildRev60RoutineData(customCorner);
  assert.equal(rev60.frequency, 2);
  assert.equal(rev60.swing, 1);
  assert.equal(rev60.strategy, 2);
  assert.deepEqual(rev60.priority, [1, 0, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(rev60.groups[0], [4, 5]);
  assert.deepEqual(rev60.groups[1], [8]);
  assert.deepEqual(rev60.backups, [[6, 0], [12], [], [], [], [], [], []]);

  const encodedStream = encodeRev60RoutineStream(rev60);
  const decodedStream = decodeRev60RoutineStream(encodedStream, 'attacking_corners');
  assert.equal(decodedStream.frequency, 2);
  assert.equal(decodedStream.swing, 1);
  assert.equal(decodedStream.strategy, 2);
  assert.deepEqual(decodedStream.priority, [1, 0, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(decodedStream.groups[0], [4, 5]);
  assert.deepEqual(decodedStream.groups[1], [8]);
  assert.deepEqual(decodedStream.backups, [[6, 0], [12], [], [], [], [], [], []]);

  // Full FMF v8 archive round-trip (Less Often = 2 -> Rev-60 byte 0)
  const lessOftenRoutine: SetPieceRoutine = {
    ...customCorner,
    frequencyWeight: 2,
    swing: 0,
    strategy: 1,
  };
  const exported = serializeSetPieceRoutineFmf(lessOftenRoutine, 'AFC Ajax');
  const parsed = parseFmfV8Archive(exported.bytes);
  assert.equal(parsed.routines.length, 1);
  assert.equal(parsed.routines[0].routine.frequency, 0);
  assert.equal(parsed.routines[0].routine.swing, 0);
  assert.equal(parsed.routines[0].routine.strategy, 1);
  assert.deepEqual(parsed.routines[0].routine.priority, [1, 0, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(parsed.routines[0].routine.backups, [[6, 0], [12], [], [], [], [], [], []]);

  // Zero CA/PA or hidden attributes in exported FMF binary
  const decodedText = new TextDecoder('latin1').decode(exported.bytes);
  assert.doesNotMatch(decodedText, /currentAbility|potentialAbility|\brawCA\b|\brawPA\b/i);
});

test('R738: buildRev60RoutineData maps O1 outlet to group 7, honors explicit backupTaskId 0, and enforces per-category strategy bounds', () => {
  const { routines } = buildDynamicSetPieceRoutines(SAMPLE_SQUAD);
  const baseAttackCorner = routines.find((r) => r.category === 'attacking_corners')!;
  const baseDirectFk = routines.find((r) => r.category === 'attacking_fk_direct')!;
  const baseDefCorner = routines.find((r) => r.category === 'defending_corners')!;
  const baseThrowIn = routines.find((r) => r.category === 'attacking_throw_ins')!;

  // 1. Unnormalized O1 outlet assignment -> group 7 (Counter-Attack Outlets)
  // 2. Explicit backupTaskId: 0 with stale backupInstruction -> exports 0 (not 6)
  // 3. Omitted backupTaskId -> falls back to inferAssignmentTaskId(backupInstruction)
  const outletAndBackupRoutine: SetPieceRoutine = {
    ...baseAttackCorner,
    strategy: 3, // Valid for corner_target (0..3)
    assignments: [
      {
        code: 'O1',
        role: 'Fast Outlet',
        player: 'Brian Brobbey',
        instruction: 'Lurk Outside Area',
        backupTaskId: 0,
        backupInstruction: 'Stay Back',
      },
      {
        code: 'D1',
        role: 'Recovery Defender',
        player: 'Josip Sutalo',
        instruction: 'Stay Back',
        backupInstruction: 'Stay Back If Needed',
      },
    ],
  };
  const outletRev60 = buildRev60RoutineData(outletAndBackupRoutine, 'attacking_corners');
  assert.deepEqual(
    outletRev60.groups[7],
    [5],
    'O1 outlet must map to group 7 via O-prefix even without counter/stay-forward text',
  );
  assert.deepEqual(outletRev60.groups[0], [], 'O1 outlet must not fall through to group 0');
  assert.deepEqual(
    outletRev60.backups[7],
    [0],
    'Explicit backupTaskId: 0 must not fall through to stale backupInstruction',
  );
  assert.deepEqual(
    outletRev60.backups[3],
    [7],
    'Missing backupTaskId must still infer from backupInstruction',
  );
  assert.equal(outletRev60.strategy, 3, 'strategy: 3 remains valid for corner_target');

  // 4. Out-of-bounds strategy: 3 on free_kick_risk (max 2) falls back to inferStrategyValue
  const fkOutOfRange: SetPieceRoutine = {
    ...baseDirectFk,
    name: 'Direct Shot Routine',
    delivery: 'Direct Shot',
    strategy: 3,
  };
  const fkRev60 = buildRev60RoutineData(fkOutOfRange, 'attacking_fk_direct');
  assert.equal(fkRev60.strategy, 0, 'free_kick_risk strategy: 3 must fall back to inferred 0');

  // 5. Out-of-bounds strategy: 3 on defensive_line (max 2) falls back to inferStrategyValue
  const defOutOfRange: SetPieceRoutine = {
    ...baseDefCorner,
    name: 'Deep Zonal Block',
    delivery: 'Deep',
    strategy: 3,
  };
  const defRev60 = buildRev60RoutineData(defOutOfRange, 'defending_fk_wide');
  assert.equal(defRev60.strategy, 2, 'defensive_line strategy: 3 must fall back to inferred 2');

  // 6. Categories where spec.hasStrategy is false keep strategy: 255
  const throwInRev60 = buildRev60RoutineData(
    { ...baseThrowIn, strategy: 1 },
    'attacking_throw_ins',
  );
  assert.equal(throwInRev60.strategy, 255);
});

test('R740: classifyFmfImportError maps all parser, Zstandard, version, handler, and unknown errors to closed reason enum', () => {
  const cases: Array<{ input: unknown; expected: string }> = [
    {
      input: new Error('Invalid FMF v8 archive: file size exceeds 4 MiB limit'),
      expected: 'file_too_large',
    },
    { input: new Error('FMF archive exceeds 2 MiB limit'), expected: 'file_too_large' },
    {
      input: new Error('Failed to fetch dynamically imported module'),
      expected: 'module_load_failed',
    },
    { input: new Error('ChunkLoadError: Loading chunk 12 failed'), expected: 'module_load_failed' },
    { input: new Error('Unsupported FMF version: 7'), expected: 'unsupported_version' },
    {
      input: new Error('Unsupported set-piece stream revision: 59'),
      expected: 'unsupported_version',
    },
    {
      input: new Error('Unsupported _data/details.aom version: 9'),
      expected: 'unsupported_version',
    },
    {
      input: new Error('Unsupported FMF routine handler: UNKNOWN_HANDLER'),
      expected: 'unsupported_handler',
    },
    {
      input: new Error('Invalid FMF v8 archive: missing _data/details.aom metadata'),
      expected: 'missing_details',
    },
    {
      input: new Error('Invalid FMF v8 archive: no set-piece routine payload found'),
      expected: 'empty_payload',
    },
    { input: new Error('Invalid Zstandard frame: magic mismatch'), expected: 'zstd_corrupt' },
    { input: new Error('Zstd decompression failed'), expected: 'zstd_corrupt' },
    { input: new Error('Invalid FMF v8 archive: magic mismatch'), expected: 'magic_mismatch' },
    {
      input: new Error('Invalid FMF routine stream: duplicate group id 0'),
      expected: 'invalid_group',
    },
    {
      input: new Error('Invalid FMF routine stream: invalid group id 99'),
      expected: 'invalid_group',
    },
    {
      input: new Error('Invalid FMF binary stream: truncated string length'),
      expected: 'truncated_or_corrupt',
    },
    {
      input: new Error('Invalid FMF v8 archive: directory pointer out of bounds'),
      expected: 'truncated_or_corrupt',
    },
    {
      input: new Error('Invalid FMF routine stream: sentinel mismatch'),
      expected: 'truncated_or_corrupt',
    },
    { input: new Error('Unexpected internal failure xyz'), expected: 'unknown' },
    { input: null, expected: 'unknown' },
    { input: 'plain string error', expected: 'unknown' },
  ];

  for (const { input, expected } of cases) {
    assert.equal(
      classifyFmfImportError(input),
      expected,
      `Expected ${String(input)} -> ${expected}`,
    );
  }
});

test('readArchiveChunk omits raw entry names on out-of-bounds and size-mismatch errors while preserving classification', () => {
  const baseRoutine = buildDynamicSetPieceRoutines(SAMPLE_SQUAD).routines[0];
  const secretName = 'KVV Zelzate Secret Corner';
  const routine = { ...baseRoutine, name: secretName };
  const validBytes = serializeSetPieceRoutineFmf(routine, 'KVV Zelzate').bytes;

  // Locate the routine entry inside the raw-block TOC:
  // [4B nameLen][name UTF-8][4B extLen][ext UTF-8][8B offset][8B storedSize][8B rawSize]
  const haystack = Buffer.from(validBytes);
  const nameBytes = Buffer.from(secretName, 'utf8');
  const namePos = haystack.lastIndexOf(nameBytes);
  assert.ok(namePos > 0, 'Expected to locate routine entry name in archive TOC');
  const extLenPos = namePos + nameBytes.byteLength;
  const extLen =
    validBytes[extLenPos] |
    (validBytes[extLenPos + 1] << 8) |
    (validBytes[extLenPos + 2] << 16) |
    (validBytes[extLenPos + 3] << 24);
  const metaPos = extLenPos + 4 + extLen;

  // 1. Corrupt offset so entry chunk is out of bounds
  const outOfBoundsBytes = new Uint8Array(validBytes);
  writeUint64LE(outOfBoundsBytes, metaPos, 999_999);
  let outOfBoundsErr: unknown;
  assert.throws(
    () => parseFmfV8Archive(outOfBoundsBytes),
    (err: unknown) => {
      outOfBoundsErr = err;
      assert.ok(err instanceof Error);
      assert.match(err.message, /out of bounds/);
      assert.doesNotMatch(err.message, /KVV Zelzate|Secret Corner/);
      return true;
    },
  );
  assert.equal(classifyFmfImportError(outOfBoundsErr), 'truncated_or_corrupt');

  // 2. Corrupt rawSize so decoded length mismatches declared rawSize
  const sizeMismatchBytes = new Uint8Array(validBytes);
  writeUint64LE(sizeMismatchBytes, metaPos + 16, 123_456);
  let sizeMismatchErr: unknown;
  assert.throws(
    () => parseFmfV8Archive(sizeMismatchBytes),
    (err: unknown) => {
      sizeMismatchErr = err;
      assert.ok(err instanceof Error);
      assert.match(err.message, /raw size mismatch/);
      assert.doesNotMatch(err.message, /KVV Zelzate|Secret Corner/);
      return true;
    },
  );
  assert.equal(classifyFmfImportError(sizeMismatchErr), 'truncated_or_corrupt');
});
