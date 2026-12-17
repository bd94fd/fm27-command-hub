import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FMF_V8_MAGIC,
  FMF_V8_VERSION,
  SP_EXTENSIONS,
  SP_HANDLERS,
  ZSTD_MAGIC,
  decodeZstdRawFrame,
  encodeZstdRawFrame,
  getFmfExtensionForCategory,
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

test('R371: encodeZstdRawFrame and decodeZstdRawFrame produce valid RFC 8878 Zstandard framing', () => {
  const sample = new TextEncoder().encode(
    'FM27 Set Piece Routine Payload · Visible Attributes Only',
  );
  const frame = encodeZstdRawFrame(sample);

  assert.deepEqual(Array.from(frame.subarray(0, 4)), Array.from(ZSTD_MAGIC));
  assert.equal(frame[4], 0xa0); // Single_Segment=1, 4-byte FCS
  const decoded = decodeZstdRawFrame(frame);
  assert.deepEqual(decoded, sample);

  // Empty payload round-trips cleanly
  const emptyFrame = encodeZstdRawFrame(new Uint8Array(0));
  assert.deepEqual(decodeZstdRawFrame(emptyFrame), new Uint8Array(0));

  // Multi-block payload (>128 KiB) round-trips cleanly
  const largePayload = new Uint8Array(140_000);
  for (let i = 0; i < largePayload.length; i += 1) {
    largePayload[i] = i & 0xff;
  }
  const largeFrame = encodeZstdRawFrame(largePayload);
  assert.deepEqual(decodeZstdRawFrame(largeFrame), largePayload);

  // Invalid frames are rejected
  assert.throws(() => decodeZstdRawFrame(new Uint8Array(4)), /too short/);
  const badMagic = new Uint8Array(frame);
  badMagic[0] = 0x00;
  assert.throws(() => decodeZstdRawFrame(badMagic), /magic mismatch/);
  const badFhd = new Uint8Array(frame);
  badFhd[4] = 0x00;
  assert.throws(() => decodeZstdRawFrame(badFhd), /Unsupported Zstandard frame header/);
});

test('R371: serializeSetPieceRoutineFmf emits valid FMF v8 archives for all 10 categories with exact extensions and zero raw CA/PA', () => {
  const squad: PlayerRecord[] = [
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

  const summary = buildDynamicSetPieceRoutines(squad);
  const coveredCategories = new Set<SetPieceCategoryKey>();

  for (const routine of summary.routines) {
    assert.ok(routine.category, `Expected category on routine ${routine.id}`);
    coveredCategories.add(routine.category);

    const file = serializeSetPieceRoutineFmf(routine, 'AFC Ajax');
    assert.equal(file.extension, SP_EXTENSIONS[routine.category]);
    assert.equal(file.extension, getFmfExtensionForCategory(routine.category));
    assert.equal(file.handler, SP_HANDLERS[routine.category]);
    assert.ok(file.filename.endsWith(file.extension));
    assert.ok(file.filename.startsWith('afc-ajax-'));

    // Verify FMF v8 outer header
    assert.deepEqual(Array.from(file.bytes.subarray(0, 6)), Array.from(FMF_V8_MAGIC));
    const parsed = parseFmfV8Archive(file.bytes);
    assert.equal(parsed.version, FMF_V8_VERSION);
    assert.equal(parsed.handler, SP_HANDLERS[routine.category]);
    assert.match(parsed.payloadText, /format="fmf_v8"/);
    assert.match(parsed.payloadText, /AFC Ajax/);

    // Zero raw CA/PA exposure guarantee
    assert.doesNotMatch(
      parsed.payloadText,
      /\b(?:current_ability|potential_ability|raw CA|raw PA|CA\/PA)\b/i,
    );
  }

  assert.equal(
    coveredCategories.size,
    10,
    'Expected all 10 FM27 set-piece categories to be covered',
  );

  // Combined pack archive verification
  const pack = serializeSetPiecePackFmf(summary.routines, 'AFC Ajax');
  assert.equal(pack.filename, 'afc-ajax-set-pieces-pack.fmf');
  assert.equal(pack.entries.length, summary.routines.length);
  const parsedPack = parseFmfV8Archive(pack.bytes);
  assert.equal(parsedPack.version, FMF_V8_VERSION);
  assert.equal(parsedPack.handler, 'sp_pack');
  assert.match(parsedPack.payloadText, /handler="set_piece_pack"/);

  // Invalid FMF archive rejections
  assert.throws(() => parseFmfV8Archive(new Uint8Array(10)), /too short/);
  const badFmf = new Uint8Array(pack.bytes);
  badFmf[0] = 0xff;
  assert.throws(() => parseFmfV8Archive(badFmf), /magic mismatch/);

  // Safe no-op in headless Node (no document)
  assert.doesNotThrow(() => triggerFmfDownload(pack.filename, pack.bytes));
});

function writeUint32LE(target: Uint8Array, offset: number, value: number): void {
  const v = value >>> 0;
  target[offset] = v & 0xff;
  target[offset + 1] = (v >>> 8) & 0xff;
  target[offset + 2] = (v >>> 16) & 0xff;
  target[offset + 3] = (v >>> 24) & 0xff;
}

function buildRawFmfV8Archive(inner: Uint8Array, compressedSizeOverride?: number): Uint8Array {
  const zstdFrame = encodeZstdRawFrame(inner);
  const archive = new Uint8Array(18 + zstdFrame.byteLength);
  archive.set(FMF_V8_MAGIC, 0);
  writeUint32LE(archive, 6, FMF_V8_VERSION);
  writeUint32LE(archive, 10, inner.byteLength);
  writeUint32LE(archive, 14, compressedSizeOverride ?? zstdFrame.byteLength);
  archive.set(zstdFrame, 18);
  return archive;
}

test('R400: serializeSetPiecePackFmf emits well-formed XML with a single top-level prolog and handles empty packs', () => {
  const squad: PlayerRecord[] = [
    makeTestPlayer('cb1', 'Josip Sutalo', 'D (C)', { jumpingReach: 17, heading: 16, marking: 16 }),
    makeTestPlayer('cm1', 'Branco van den Boomen', 'M (C)', { corners: 16, freeKicks: 17 }),
  ];
  const routines = buildDynamicSetPieceRoutines(squad).routines;
  const twoRoutinePack = serializeSetPiecePackFmf(routines.slice(0, 2), 'AFC Ajax');
  const parsedTwo = parseFmfV8Archive(twoRoutinePack.bytes);

  assert.ok(parsedTwo.payloadText.startsWith('<?xml version="1.0" encoding="utf-8"?>\n'));
  const declarations = parsedTwo.payloadText.match(/<\?xml\b[^?]*\?>/g) ?? [];
  assert.equal(declarations.length, 1, 'Multi-routine pack must emit exactly one XML declaration');
  assert.equal(parsedTwo.payloadText.indexOf('<?xml', 1), -1);
  assert.match(parsedTwo.payloadText, /<list id="routines">\n<record format="fmf_v8"/);

  // Full 10-routine pack also has exactly one prolog while standalone entries retain theirs
  const fullPack = serializeSetPiecePackFmf(routines, 'AFC Ajax');
  const parsedFull = parseFmfV8Archive(fullPack.bytes);
  assert.equal((parsedFull.payloadText.match(/<\?xml\b/g) ?? []).length, 1);
  for (const entry of fullPack.entries) {
    const parsedEntry = parseFmfV8Archive(entry.bytes);
    assert.ok(parsedEntry.payloadText.startsWith('<?xml version="1.0" encoding="utf-8"?>\n'));
    assert.equal((parsedEntry.payloadText.match(/<\?xml\b/g) ?? []).length, 1);
  }

  // Empty routines pack emits a valid empty <list id="routines"> element
  const emptyPack = serializeSetPiecePackFmf([], 'AFC Ajax');
  assert.equal(emptyPack.entries.length, 0);
  const parsedEmpty = parseFmfV8Archive(emptyPack.bytes);
  assert.equal((parsedEmpty.payloadText.match(/<\?xml\b/g) ?? []).length, 1);
  assert.match(parsedEmpty.payloadText, /count="0"/);
  assert.match(parsedEmpty.payloadText, /<list id="routines">\n {2}<\/list>/);
});

test('R400: decodeZstdRawFrame rejects oversized FCS before allocating untrusted buffers', () => {
  for (const oversizedFcs of [1, 256 * 1024 * 1024, 4_294_674_813, 0xffff_ffff]) {
    const malformedFrame = new Uint8Array(12);
    malformedFrame.set(ZSTD_MAGIC, 0);
    malformedFrame[4] = 0xa0;
    writeUint32LE(malformedFrame, 5, oversizedFcs);
    // Minimal last raw block of size 0
    malformedFrame[9] = 0x01;
    malformedFrame[10] = 0x00;
    malformedFrame[11] = 0x00;

    assert.throws(
      () => decodeZstdRawFrame(malformedFrame),
      /declared content size exceeds frame length/,
      `Expected oversized FCS=${oversizedFcs} to throw before allocation`,
    );
  }

  // Off-by-one FCS on a non-empty frame is also rejected
  const validFrame = encodeZstdRawFrame(new TextEncoder().encode('hello'));
  const offByOne = new Uint8Array(validFrame);
  writeUint32LE(offByOne, 5, offByOne.byteLength - 12 + 1);
  assert.throws(() => decodeZstdRawFrame(offByOne), /declared content size exceeds frame length/);
});

test('R400: parseFmfV8Archive validates outer compressed frame and inner record slice bounds', () => {
  // 1. Outer compressedSize exceeds available bytes (18 + compressedSize > bytes.byteLength)
  const validInner = new Uint8Array([
    0x02, 0x00, 0x73, 0x70, 0x03, 0x00, 0x00, 0x00, 0x3c, 0x72, 0x3e,
  ]);
  const truncatedOuter = buildRawFmfV8Archive(
    validInner,
    encodeZstdRawFrame(validInner).byteLength + 1,
  );
  assert.throws(() => parseFmfV8Archive(truncatedOuter), /truncated compressed frame/);

  const hugeOuter = buildRawFmfV8Archive(validInner, 0xffff_ffff);
  assert.throws(() => parseFmfV8Archive(hugeOuter), /truncated compressed frame/);

  // 2. Inner record shorter than minimum 6-byte header (2-byte handlerLen + 4-byte payloadLen)
  const shortInnerArchive = buildRawFmfV8Archive(new Uint8Array([0x00, 0x00, 0x00, 0x00, 0x00]));
  assert.throws(() => parseFmfV8Archive(shortInnerArchive), /inner record too short/);

  // 3. Handler length overruns inner record before 4-byte payloadLen
  const badHandlerInner = new Uint8Array([0x10, 0x00, 0x61, 0x62, 0x00, 0x00, 0x00, 0x00]);
  const badHandlerArchive = buildRawFmfV8Archive(badHandlerInner);
  assert.throws(() => parseFmfV8Archive(badHandlerArchive), /truncated handler header/);

  // 4. Truncated payload (declared payloadLen=255, only 3 bytes "<r>" present)
  const truncatedPayloadInner = new Uint8Array([
    0x02, 0x00, 0x73, 0x70, 0xff, 0x00, 0x00, 0x00, 0x3c, 0x72, 0x3e,
  ]);
  const truncatedPayloadArchive = buildRawFmfV8Archive(truncatedPayloadInner);
  assert.throws(() => parseFmfV8Archive(truncatedPayloadArchive), /payload length mismatch/);

  // 5. Trailing unconsumed bytes (declared payloadLen=2, 3 bytes "<r>" present)
  const trailingPayloadInner = new Uint8Array([
    0x02, 0x00, 0x73, 0x70, 0x02, 0x00, 0x00, 0x00, 0x3c, 0x72, 0x3e,
  ]);
  const trailingPayloadArchive = buildRawFmfV8Archive(trailingPayloadInner);
  assert.throws(() => parseFmfV8Archive(trailingPayloadArchive), /payload length mismatch/);

  // 6. Valid exact-length inner record (including empty payload) parses cleanly
  const parsedValid = parseFmfV8Archive(buildRawFmfV8Archive(validInner));
  assert.equal(parsedValid.handler, 'sp');
  assert.equal(parsedValid.payloadText, '<r>');

  const emptyPayloadInner = new Uint8Array([0x02, 0x00, 0x73, 0x70, 0x00, 0x00, 0x00, 0x00]);
  const parsedEmptyPayload = parseFmfV8Archive(buildRawFmfV8Archive(emptyPayloadInner));
  assert.equal(parsedEmptyPayload.handler, 'sp');
  assert.equal(parsedEmptyPayload.payloadText, '');
});
