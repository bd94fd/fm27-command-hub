/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure TypeScript FM27 FMF v8 binary set-piece routine codec (R371 / R447).
 * Produces and decodes FM27-compatible `.acspr`, `.dcspr`, `.afkspr`,
 * `.dfkspr`, `.tispr`, and `.fmf` archives offline in the browser:
 *  - 9-byte FMF v8 header (`0201666d662e080000`)
 *  - 17-byte directory pointer (`<QQB`)
 *  - RFC 8878 Zstandard frames (raw-block encode; full raw/RLE/compressed decode via `fzstd`)
 *  - `_data/details.aom` (AOM v4 with exact `*_ROUTINE_TYPE_HANDLER` strings)
 *  - Rev-60 binary routine stream (`swing`, `strategy`, `groups`, `priority`, `backups`, `frequency`)
 *  - Trailing 9-byte FMF v8 header + Zstandard Table of Contents (TOC)
 *
 * Uses visible 1-20 squad attributes only (zero raw CA/PA, zero live hooks).
 */

import { decompress as zstdDecompress } from 'fzstd';
import type {
  PlayerRecord,
  SetPieceCategoryKey,
  SetPieceFmfExtension,
  SetPieceRoutine,
} from '../types/fm27';
import { rankSetPieceSpecialists, type UncappedSetPieceSpecialists } from './fmSyncEngine';
import { MISSING_VALUE } from './formatting';
import {
  inferAssignmentGroupId,
  inferAssignmentTaskId,
  STRATEGY_OPTIONS_BY_KIND,
} from './setPieceEditor';

/** FMF v8 6-byte file magic prefix: `\x02\x01fmf.` */
export const FMF_V8_MAGIC = new Uint8Array([0x02, 0x01, 0x66, 0x6d, 0x66, 0x2e]);
/** FMF v8 full 9-byte header: `0201666d662e080000` */
export const FMF_V8_HEADER = new Uint8Array([0x02, 0x01, 0x66, 0x6d, 0x66, 0x2e, 0x08, 0x00, 0x00]);
export const FMF_V8_VERSION = 8;
/** FM27 set-piece binary stream revision. */
export const FMF_REV60_STREAM_REVISION = 60;
/** AOM v4 8-byte header: `\x03\x01moa.` + version 4 (u16 LE). */
export const AOM_V4_HEADER = new Uint8Array([0x03, 0x01, 0x6d, 0x6f, 0x61, 0x2e, 0x04, 0x00]);
const AOM_BUILD_METADATA = new Uint8Array([
  0x02, 0x00, 0x01, 0x00, 0x02, 0x81, 0x49, 0x0d, 0x03, 0x01, 0x00, 0x10,
]);
const REV60_NULL_SENTINEL = 0x4e554c4c;

/** RFC 8878 Zstandard frame magic number (0xFD2FB528 little-endian). */
export const ZSTD_MAGIC = new Uint8Array([0x28, 0xb5, 0x2f, 0xfd]);
/** RFC 8878 raw block chunk size (64 KiB, matching Fm-Match-Lab). */
const ZSTD_RAW_BLOCK_SIZE = 65_536;
/** RFC 8878 maximum decompressed block size (128 KiB). */
const ZSTD_MAX_BLOCK_SIZE = 128 * 1024;

/** Strict safety caps for untrusted browser file imports. */
export const MAX_FMF_ARCHIVE_BYTES = 2 * 1024 * 1024;
export const MAX_ZSTD_FRAME_BYTES = 2 * 1024 * 1024;
export const MAX_ZSTD_DECOMPRESSED_BYTES = 4 * 1024 * 1024;
const MAX_TOC_ENTRIES = 64;
const MAX_TOC_DEPTH = 4;
const MAX_HANDLER_STRING_BYTES = 100;
const REV60_GROUP_COUNT = 8;

const HANDLER_SUFFIX = '_ROUTINE_TYPE_HANDLER';

export const SET_PIECE_PACK_HANDLER = `SET_PIECE_PACK${HANDLER_SUFFIX}`;

export interface SetPieceCategorySpec {
  readonly kind: number;
  readonly category: SetPieceCategoryKey;
  readonly label: string;
  readonly extension: SetPieceFmfExtension;
  readonly handler: string;
  readonly hasSwing: boolean;
  readonly hasStrategy: boolean;
  readonly strategyKind: 'corner_target' | 'free_kick_risk' | 'defensive_line' | null;
}

const SP_SPEC_ROWS: readonly (readonly [
  SetPieceCategoryKey,
  string,
  SetPieceFmfExtension,
  string,
  boolean,
  SetPieceCategorySpec['strategyKind'],
])[] = [
  ['defending_corners', 'Defending Corners', '.dcspr', 'DEFEND_CORNER', false, null],
  [
    'defending_fk_direct',
    'Defending Direct Free Kicks',
    '.dfkspr',
    'DEFEND_FREE_KICK',
    false,
    null,
  ],
  [
    'defending_fk_wide',
    'Defending Wide Free Kicks',
    '.dfkspr',
    'DEFEND_ID_WIDE_FREE_KICK',
    false,
    'defensive_line',
  ],
  [
    'defending_fk_indirect',
    'Defending Indirect Free Kicks',
    '.dfkspr',
    'DEFEND_ID_DEEP_FREE_KICK',
    false,
    'defensive_line',
  ],
  ['defending_throw_ins', 'Defending Throw-ins', '.tispr', 'DEFEND_LONG_THROW_IN', false, null],
  ['attacking_corners', 'Attacking Corners', '.acspr', 'ATTACK_CORNER', true, 'corner_target'],
  [
    'attacking_fk_direct',
    'Attacking Direct Free Kicks',
    '.afkspr',
    'ATTACK_FREE_KICK',
    false,
    'free_kick_risk',
  ],
  [
    'attacking_fk_wide',
    'Attacking Wide Free Kicks',
    '.afkspr',
    'ATTACK_ID_WIDE_FREE_KICK',
    true,
    'free_kick_risk',
  ],
  [
    'attacking_fk_indirect',
    'Attacking Indirect Free Kicks',
    '.afkspr',
    'ATTACK_ID_DEEP_FREE_KICK',
    false,
    'free_kick_risk',
  ],
  ['attacking_throw_ins', 'Attacking Throw-ins', '.tispr', 'THROW_IN', false, null],
];

const extensionsMap = {} as Record<SetPieceCategoryKey, SetPieceFmfExtension>;
const handlersMap = {} as Record<SetPieceCategoryKey, string>;
const specsMap = {} as Record<SetPieceCategoryKey, SetPieceCategorySpec>;
const handlerToCategoryMap: Record<string, SetPieceCategoryKey> = {};

SP_SPEC_ROWS.forEach(
  ([category, label, extension, handlerPrefix, hasSwing, strategyKind], kind) => {
    const handler = `${handlerPrefix}${HANDLER_SUFFIX}`;
    extensionsMap[category] = extension;
    handlersMap[category] = handler;
    handlerToCategoryMap[handler] = category;
    specsMap[category] = {
      kind,
      category,
      label,
      extension,
      handler,
      hasSwing,
      hasStrategy: strategyKind !== null,
      strategyKind,
    };
  },
);

export const SP_EXTENSIONS: Readonly<Record<SetPieceCategoryKey, SetPieceFmfExtension>> =
  extensionsMap;

/** Exact FM27 `_data/details.aom` `*_ROUTINE_TYPE_HANDLER` strings across all 10 categories. */
export const SP_HANDLERS: Readonly<Record<SetPieceCategoryKey, string>> = handlersMap;

export const SP_CATEGORY_SPECS: Readonly<Record<SetPieceCategoryKey, SetPieceCategorySpec>> =
  specsMap;

export const SP_HANDLER_TO_CATEGORY: Readonly<Record<string, SetPieceCategoryKey>> =
  handlerToCategoryMap;

const ROLE_GROUP_LABELS: readonly string[] = [
  'Aerial Target',
  'Box Threat',
  'Creator',
  'Recovery Defender',
  'Set-Piece Marker',
  'Set-Piece Taker',
  'Wall Anchor',
  'Counter Outlet',
];

const ROLE_GROUP_PREFIXES: readonly string[] = ['A', 'B', 'C', 'D', 'M', 'T', 'W', 'O'];

const TASK_ID_LABELS: readonly string[] = [
  'Balanced Role Duty',
  'Attack Near Post',
  'Attack Far Post',
  'Mark Keeper',
  'Attack Ball from Edge of Area',
  'Lurk Outside Area',
  'Stay Back',
  'Stay Back If Needed',
  'Zonal Mark 6-Yd Box',
  'Man Mark Primary Runner',
  'Form Wall',
  'Stay Forward (Counter Outlet)',
  'Come Short / Recycle Option',
  'Disrupt Wall / Sightline',
  'Launch Long Throw',
  'Attack Penalty Spot',
];

const FREQUENCY_LABELS: readonly string[] = ['Less Often', 'Normal', 'More Often'];

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder('utf-8');

function writeUint16LE(target: Uint8Array, offset: number, value: number): void {
  const v = value & 0xffff;
  target[offset] = v & 0xff;
  target[offset + 1] = (v >>> 8) & 0xff;
}

function readUint16LE(source: Uint8Array, offset: number): number {
  return (source[offset] | (source[offset + 1] << 8)) & 0xffff;
}

function writeUint32LE(target: Uint8Array, offset: number, value: number): void {
  const v = value >>> 0;
  target[offset] = v & 0xff;
  target[offset + 1] = (v >>> 8) & 0xff;
  target[offset + 2] = (v >>> 16) & 0xff;
  target[offset + 3] = (v >>> 24) & 0xff;
}

function readUint32LE(source: Uint8Array, offset: number): number {
  return (
    (source[offset] |
      (source[offset + 1] << 8) |
      (source[offset + 2] << 16) |
      (source[offset + 3] << 24)) >>>
    0
  );
}

function writeUint64LE(target: Uint8Array, offset: number, value: number): void {
  const safe = Math.max(0, Math.floor(value));
  const lo = safe >>> 0;
  const hi = Math.floor(safe / 0x1_0000_0000) >>> 0;
  writeUint32LE(target, offset, lo);
  writeUint32LE(target, offset + 4, hi);
}

function readUint64LE(source: Uint8Array, offset: number): number {
  const lo = readUint32LE(source, offset);
  const hi = readUint32LE(source, offset + 4);
  if (hi > 0x001f_ffff) {
    return Number.MAX_SAFE_INTEGER;
  }
  return hi * 0x1_0000_0000 + lo;
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const part of parts) {
    total += part.byteLength;
  }
  const out = new Uint8Array(total);
  let pos = 0;
  for (const part of parts) {
    out.set(part, pos);
    pos += part.byteLength;
  }
  return out;
}

function encodeLengthPrefixedString(value: string): Uint8Array {
  const raw = TEXT_ENCODER.encode(value);
  const out = new Uint8Array(4 + raw.byteLength);
  writeUint32LE(out, 0, raw.byteLength);
  out.set(raw, 4);
  return out;
}

function readLengthPrefixedString(
  source: Uint8Array,
  cursor: number,
  maxBytes = 4096,
): { value: string; nextCursor: number } {
  if (cursor + 4 > source.byteLength) {
    throw new Error('Invalid FMF binary stream: truncated string length');
  }
  const byteLen = readUint32LE(source, cursor);
  if (byteLen > maxBytes) {
    throw new Error(`Invalid FMF binary stream: string length ${byteLen} exceeds cap`);
  }
  const start = cursor + 4;
  if (start + byteLen > source.byteLength) {
    throw new Error('Invalid FMF binary stream: truncated string payload');
  }
  return {
    value: TEXT_DECODER.decode(source.subarray(start, start + byteLen)),
    nextCursor: start + byteLen,
  };
}

function bytesEqual(a: Uint8Array, aOffset: number, b: Uint8Array): boolean {
  if (aOffset + b.byteLength > a.byteLength) return false;
  for (let i = 0; i < b.byteLength; i += 1) {
    if (a[aOffset + i] !== b[i]) return false;
  }
  return true;
}

function getStreamMagicBytes(extension: SetPieceFmfExtension): Uint8Array {
  // Matches Fm-Match-Lab: magic = (ext[1:4][::-1] + '.').encode('ascii')
  const reversed = extension.slice(1, 4).split('').reverse().join('') + '.';
  return TEXT_ENCODER.encode(reversed);
}

/**
 * Encodes arbitrary bytes into a standards-compliant RFC 8878 Zstandard frame
 * using single-segment raw (uncompressed) data blocks.
 */
export function encodeZstdRawFrame(payload: Uint8Array): Uint8Array {
  const totalLen = payload.byteLength;
  const blockCount = Math.max(1, Math.ceil(totalLen / ZSTD_RAW_BLOCK_SIZE));
  // Header: 4-byte magic + 1-byte FHD (0xA0: Single_Segment=1, 4-byte FCS) + 4-byte FCS
  const headerLen = 9;
  const outputLen = headerLen + blockCount * 3 + totalLen;
  const out = new Uint8Array(outputLen);

  out.set(ZSTD_MAGIC, 0);
  // FHD = Frame_Content_Size_Flag(10b = 0x80) | Single_Segment_Flag(1 = 0x20)
  out[4] = 0xa0;
  writeUint32LE(out, 5, totalLen);

  let srcPos = 0;
  let dstPos = headerLen;
  for (let blockIdx = 0; blockIdx < blockCount; blockIdx += 1) {
    const remaining = totalLen - srcPos;
    const blockSize = Math.min(remaining, ZSTD_RAW_BLOCK_SIZE);
    const isLast = blockIdx === blockCount - 1 ? 1 : 0;
    // Block_Header (24-bit LE): bit 0 = Last_Block, bits 1-2 = Block_Type (0 = Raw_Block), bits 3-23 = Block_Size
    const blockHeader = ((blockSize << 3) | isLast) >>> 0;
    out[dstPos] = blockHeader & 0xff;
    out[dstPos + 1] = (blockHeader >>> 8) & 0xff;
    out[dstPos + 2] = (blockHeader >>> 16) & 0xff;
    dstPos += 3;

    if (blockSize > 0) {
      out.set(payload.subarray(srcPos, srcPos + blockSize), dstPos);
      srcPos += blockSize;
      dstPos += blockSize;
    }
  }

  return out;
}

export interface DecodeZstdOptions {
  maxFrameBytes?: number;
  maxDecompressedBytes?: number;
}

/**
 * Decodes any RFC 8878 Zstandard frame (raw, RLE, or compressed blocks)
 * with strict pre-allocation frame-size and decompressed-byte caps.
 */
export function decodeZstdFrame(frame: Uint8Array, options: DecodeZstdOptions = {}): Uint8Array {
  const maxFrameBytes = options.maxFrameBytes ?? MAX_ZSTD_FRAME_BYTES;
  const maxDecompressedBytes = options.maxDecompressedBytes ?? MAX_ZSTD_DECOMPRESSED_BYTES;

  if (frame.byteLength > maxFrameBytes) {
    throw new Error(
      `Invalid Zstandard frame: size ${frame.byteLength} exceeds ${maxFrameBytes} byte limit`,
    );
  }
  if (frame.byteLength < 8) {
    throw new Error('Invalid Zstandard frame: too short');
  }
  if (!bytesEqual(frame, 0, ZSTD_MAGIC)) {
    throw new Error('Invalid Zstandard frame: magic mismatch');
  }

  const fhd = frame[4];
  const fcsFlag = (fhd >>> 6) & 3;
  const singleSegment = ((fhd >>> 5) & 1) === 1;
  const reservedBit = (fhd >>> 3) & 1;
  const hasChecksum = ((fhd >>> 2) & 1) === 1;
  const dictIdFlag = fhd & 3;

  if (reservedBit !== 0) {
    throw new Error(`Invalid Zstandard frame: reserved header bit set (0x${fhd.toString(16)})`);
  }

  let headerPos = 5;
  if (!singleSegment) {
    headerPos += 1; // Window_Descriptor
  }
  const dictIdSizes = [0, 1, 2, 4] as const;
  headerPos += dictIdSizes[dictIdFlag];

  const fcsSize =
    fcsFlag === 0 ? (singleSegment ? 1 : 0) : fcsFlag === 1 ? 2 : fcsFlag === 2 ? 4 : 8;
  if (headerPos + fcsSize + 3 > frame.byteLength) {
    throw new Error('Invalid Zstandard frame: truncated header or block');
  }

  let declaredFcs: number | null = null;
  if (fcsSize === 1) {
    declaredFcs = frame[headerPos];
  } else if (fcsSize === 2) {
    declaredFcs = readUint16LE(frame, headerPos) + 256;
  } else if (fcsSize === 4) {
    declaredFcs = readUint32LE(frame, headerPos);
  } else if (fcsSize === 8) {
    declaredFcs = readUint64LE(frame, headerPos);
  }

  if (declaredFcs !== null && declaredFcs > maxDecompressedBytes) {
    throw new Error(
      `Invalid Zstandard frame: declared content size ${declaredFcs} exceeds ${maxDecompressedBytes} byte limit`,
    );
  }

  let blockPos = headerPos + fcsSize;
  let cumulativeUpperBound = 0;
  let exactRawOrRleOutput = 0;
  let allRawOrRle = true;

  for (;;) {
    if (blockPos + 3 > frame.byteLength) {
      throw new Error('Invalid Zstandard frame: truncated block header');
    }
    const blockHeader =
      (frame[blockPos] | (frame[blockPos + 1] << 8) | (frame[blockPos + 2] << 16)) >>> 0;
    const isLast = (blockHeader & 1) === 1;
    const blockType = (blockHeader >>> 1) & 3;
    const blockSize = blockHeader >>> 3;
    blockPos += 3;

    if (blockType === 3) {
      throw new Error('Invalid Zstandard frame: reserved block type 3');
    }
    if (blockSize > ZSTD_MAX_BLOCK_SIZE) {
      throw new Error(
        `Invalid Zstandard frame: block size ${blockSize} exceeds ${ZSTD_MAX_BLOCK_SIZE} byte limit`,
      );
    }

    const payloadBytesInFrame = blockType === 1 ? 1 : blockSize;
    if (blockPos + payloadBytesInFrame > frame.byteLength) {
      throw new Error(
        blockType === 0
          ? 'Invalid Zstandard frame: truncated raw block payload'
          : 'Invalid Zstandard frame: truncated block payload',
      );
    }
    blockPos += payloadBytesInFrame;

    if (blockType === 2) {
      allRawOrRle = false;
      cumulativeUpperBound += ZSTD_MAX_BLOCK_SIZE;
    } else {
      exactRawOrRleOutput += blockSize;
      cumulativeUpperBound += blockSize;
    }

    if (cumulativeUpperBound > maxDecompressedBytes) {
      throw new Error(
        `Invalid Zstandard frame: block output upper bound ${cumulativeUpperBound} exceeds ${maxDecompressedBytes} byte limit`,
      );
    }

    if (isLast) {
      break;
    }
  }

  const expectedFrameLength = blockPos + (hasChecksum ? 4 : 0);
  if (expectedFrameLength > frame.byteLength) {
    throw new Error('Invalid Zstandard frame: truncated content checksum');
  }
  if (expectedFrameLength !== frame.byteLength) {
    throw new Error('Invalid Zstandard frame: trailing or concatenated frames are not allowed');
  }

  if (allRawOrRle && declaredFcs !== null && declaredFcs !== exactRawOrRleOutput) {
    if (declaredFcs > exactRawOrRleOutput) {
      throw new Error(
        `Invalid Zstandard frame: declared content size ${declaredFcs} exceeds raw/RLE block output ${exactRawOrRleOutput}`,
      );
    }
    throw new Error(
      `Invalid Zstandard frame: declared content size ${declaredFcs} does not match raw/RLE block output ${exactRawOrRleOutput}`,
    );
  }

  let decoded: Uint8Array;
  try {
    decoded = zstdDecompress(frame);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Invalid Zstandard frame: ${message}`);
  }

  if (decoded.byteLength > maxDecompressedBytes) {
    throw new Error(
      `Invalid Zstandard frame: decompressed size ${decoded.byteLength} exceeds ${maxDecompressedBytes} byte limit`,
    );
  }
  if (declaredFcs !== null && decoded.byteLength !== declaredFcs) {
    throw new Error('Invalid Zstandard frame: decompressed size does not match declared FCS');
  }
  return decoded;
}

function resolveRoutineCategory(routine: SetPieceRoutine): SetPieceCategoryKey {
  if (routine.category) return routine.category;
  if (routine.id === 'defending-corners') return 'defending_corners';
  return 'attacking_corners';
}

function slugifyFileSegment(value: string): string {
  const cleaned = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'routine';
}

function deterministicUuid10(seedText: string): Uint8Array {
  // Deterministic 10-byte identifier (no PII, stable across exports)
  const raw = TEXT_ENCODER.encode(seedText);
  const out = new Uint8Array(10);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  for (let i = 0; i < raw.byteLength; i += 1) {
    h1 = Math.imul(h1 ^ raw[i], 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (raw[i] + i), 0x85ebca6b) >>> 0;
  }
  writeUint32LE(out, 0, h1);
  writeUint32LE(out, 4, h2);
  writeUint16LE(out, 8, (h1 ^ h2) & 0xffff);
  return out;
}

/**
 * Builds an AOM v4 `_data/details.aom` record matching FM27 and Fm-Match-Lab.
 */
export function buildAomDetails(
  handler: string,
  title: string,
  description = 'FM27 Command Hub set-piece routine',
): Uint8Array {
  const zeros6 = new Uint8Array(6);
  const workshopUnpublished16 = new Uint8Array(16);
  workshopUnpublished16.fill(0xff);
  return concatBytes([
    AOM_V4_HEADER,
    encodeLengthPrefixedString(handler),
    encodeLengthPrefixedString(title),
    encodeLengthPrefixedString(description),
    zeros6,
    workshopUnpublished16,
    encodeLengthPrefixedString('FM27 Tactics'),
    AOM_BUILD_METADATA,
    deterministicUuid10(`${handler}:${title}`),
  ]);
}

export interface ParsedAomDetails {
  version: number;
  handler: string;
  title: string;
  description: string;
}

/**
 * Parses an AOM v4 `_data/details.aom` record and extracts its routine handler.
 */
export function parseAomDetails(bytes: Uint8Array): ParsedAomDetails {
  if (bytes.byteLength < 12) {
    throw new Error('Invalid _data/details.aom: too short');
  }
  if (!bytesEqual(bytes, 0, AOM_V4_HEADER.subarray(0, 6))) {
    throw new Error('Invalid _data/details.aom: AOM magic mismatch');
  }
  const version = readUint16LE(bytes, 6);
  if (version !== 4) {
    throw new Error(`Unsupported _data/details.aom version: ${version}`);
  }
  const handlerRes = readLengthPrefixedString(bytes, 8, MAX_HANDLER_STRING_BYTES);
  let title = '';
  let description = '';
  if (handlerRes.nextCursor + 4 <= bytes.byteLength) {
    const titleRes = readLengthPrefixedString(bytes, handlerRes.nextCursor, 512);
    title = titleRes.value;
    if (titleRes.nextCursor + 4 <= bytes.byteLength) {
      const descRes = readLengthPrefixedString(bytes, titleRes.nextCursor, 1024);
      description = descRes.value;
    }
  }
  return {
    version,
    handler: handlerRes.value,
    title,
    description,
  };
}

export interface FmfRev60RoutineData {
  category: SetPieceCategoryKey;
  handler: string;
  kind: number;
  name: string;
  swing: number;
  strategy: number;
  groups: number[][];
  priority: number[];
  backups: number[][];
  frequency: number;
  opaqueFlags: number;
}

export interface DecodedFmfRoutineSlot {
  slotCode: string;
  groupId: number;
  groupLabel: string;
  taskId: number;
  instruction: string;
  backupTaskId: number;
}

function inferSwingValue(spec: SetPieceCategorySpec, routine: SetPieceRoutine): number {
  if (!spec.hasSwing) return 255;
  return /outswing/i.test(routine.delivery) ? 1 : 0;
}

function inferStrategyValue(spec: SetPieceCategorySpec, routine: SetPieceRoutine): number {
  if (!spec.hasStrategy) return 255;
  const text = `${routine.delivery} ${routine.subType ?? ''} ${routine.name}`.toLowerCase();
  if (spec.strategyKind === 'corner_target') {
    if (text.includes('near post')) return 0;
    if (text.includes('far post')) return 2;
    if (text.includes('short')) return 3;
    return 1; // Centre
  }
  if (spec.strategyKind === 'defensive_line') {
    if (text.includes('high')) return 0;
    if (text.includes('deep') || text.includes('low')) return 2;
    return 1;
  }
  // free_kick_risk
  if (text.includes('direct') || text.includes('shot')) return 0;
  if (text.includes('far') || text.includes('overload')) return 2;
  return 1;
}

/**
 * Converts a UI `SetPieceRoutine` into an FM27 rev-60 binary routine record
 * using visible role assignments only (zero raw CA/PA).
 */
export function buildRev60RoutineData(
  routine: SetPieceRoutine,
  categoryOverride?: SetPieceCategoryKey,
): FmfRev60RoutineData {
  const category = categoryOverride ?? resolveRoutineCategory(routine);
  const spec = SP_CATEGORY_SPECS[category];
  const groups: number[][] = Array.from({ length: REV60_GROUP_COUNT }, () => []);
  const backups: number[][] = Array.from({ length: REV60_GROUP_COUNT }, () => []);
  const seenPriority: number[] = [];

  for (const assignment of routine.assignments) {
    const groupId =
      typeof assignment.groupId === 'number' &&
      Number.isInteger(assignment.groupId) &&
      assignment.groupId >= 0 &&
      assignment.groupId < REV60_GROUP_COUNT
        ? assignment.groupId
        : inferAssignmentGroupId(assignment.code, assignment.role, assignment.instruction);
    const taskId =
      typeof assignment.taskId === 'number' &&
      Number.isInteger(assignment.taskId) &&
      assignment.taskId >= 0 &&
      assignment.taskId <= 255
        ? assignment.taskId
        : inferAssignmentTaskId(assignment.instruction);
    const backupTaskId =
      typeof assignment.backupTaskId === 'number' &&
      Number.isInteger(assignment.backupTaskId) &&
      assignment.backupTaskId >= 0 &&
      assignment.backupTaskId <= 255
        ? assignment.backupTaskId
        : assignment.backupInstruction &&
            assignment.backupInstruction.trim() !== '' &&
            assignment.backupInstruction.trim().toLowerCase() !== 'none'
          ? inferAssignmentTaskId(assignment.backupInstruction)
          : 0;

    if (groups[groupId].length < 10) {
      groups[groupId].push(taskId);
      backups[groupId].push(backupTaskId);
    }
    if (!seenPriority.includes(groupId)) {
      seenPriority.push(groupId);
    }
  }

  let priority: number[];
  if (Array.isArray(routine.roleGroupPriority) && routine.roleGroupPriority.length > 0) {
    const seen = new Set<number>();
    priority = [];
    for (const gid of routine.roleGroupPriority) {
      if (Number.isInteger(gid) && gid >= 0 && gid < REV60_GROUP_COUNT && !seen.has(gid)) {
        seen.add(gid);
        priority.push(gid);
      }
    }
    for (const gid of seenPriority) {
      if (!seen.has(gid)) {
        seen.add(gid);
        priority.push(gid);
      }
    }
  } else {
    priority = seenPriority;
  }

  const swing = spec.hasSwing
    ? routine.swing === 0 || routine.swing === 1
      ? routine.swing
      : inferSwingValue(spec, routine)
    : 255;

  let strategy = 255;
  if (spec.hasStrategy && spec.strategyKind) {
    const validMax = STRATEGY_OPTIONS_BY_KIND[spec.strategyKind].length - 1;
    strategy =
      typeof routine.strategy === 'number' &&
      Number.isInteger(routine.strategy) &&
      routine.strategy >= 0 &&
      routine.strategy <= validMax
        ? routine.strategy
        : inferStrategyValue(spec, routine);
  }

  const frequency = routine.frequencyWeight === 2 ? 0 : routine.frequencyWeight === 8 ? 2 : 1;

  const title = routine.name.slice(0, 64) || spec.label;

  return {
    category,
    handler: spec.handler,
    kind: spec.kind,
    name: title,
    swing,
    strategy,
    groups,
    priority,
    backups,
    frequency,
    opaqueFlags: 0,
  };
}

/**
 * Encodes an `FmfRev60RoutineData` record into FM27's rev-60 binary stream format
 * matching `Fm-Match-Lab/src/fm27_fmf.py`.
 */
export function encodeRev60RoutineStream(data: FmfRev60RoutineData): Uint8Array {
  const spec = SP_CATEGORY_SPECS[data.category];
  const magic = getStreamMagicBytes(spec.extension);
  const parts: Uint8Array[] = [];

  // 8-byte stream header: [0x03, 0x01, ...magic(4), 60 (u16 LE)]
  const streamHeader = new Uint8Array(8);
  streamHeader[0] = 0x03;
  streamHeader[1] = 0x01;
  streamHeader.set(magic, 2);
  writeUint16LE(streamHeader, 6, FMF_REV60_STREAM_REVISION);
  parts.push(streamHeader);

  if (data.swing !== 255) {
    parts.push(new Uint8Array([data.swing & 0xff]));
  }
  if (data.strategy !== 255) {
    parts.push(new Uint8Array([data.strategy & 0xff]));
  }

  for (let g = 0; g < REV60_GROUP_COUNT; g += 1) {
    const values = data.groups[g] ?? [];
    const groupBytes = new Uint8Array(2 + values.length);
    groupBytes[0] = g;
    groupBytes[1] = values.length & 0xff;
    for (let i = 0; i < values.length; i += 1) {
      groupBytes[2 + i] = values[i] & 0xff;
    }
    parts.push(groupBytes);
  }

  const priorityBytes = new Uint8Array(1 + data.priority.length);
  priorityBytes[0] = data.priority.length & 0xff;
  for (let i = 0; i < data.priority.length; i += 1) {
    priorityBytes[1 + i] = data.priority[i] & 0xff;
  }
  parts.push(priorityBytes);

  const backupTriples: Array<[number, number, number]> = [];
  for (let g = 0; g < data.backups.length; g += 1) {
    const groupBackups = data.backups[g] ?? [];
    for (let i = 0; i < groupBackups.length; i += 1) {
      const v = groupBackups[i];
      if (v) {
        backupTriples.push([g & 0xff, i & 0xff, v & 0xff]);
      }
    }
  }
  const backupsBytes = new Uint8Array(1 + backupTriples.length * 3);
  backupsBytes[0] = backupTriples.length & 0xff;
  for (let idx = 0; idx < backupTriples.length; idx += 1) {
    const [g, i, v] = backupTriples[idx];
    backupsBytes[1 + idx * 3] = g;
    backupsBytes[1 + idx * 3 + 1] = i;
    backupsBytes[1 + idx * 3 + 2] = v;
  }
  parts.push(backupsBytes);

  parts.push(encodeLengthPrefixedString(data.name));

  const trailer = new Uint8Array(6);
  trailer[0] = data.frequency & 0xff;
  writeUint32LE(trailer, 1, REV60_NULL_SENTINEL);
  trailer[5] = data.opaqueFlags & 0xff;
  parts.push(trailer);

  return concatBytes(parts);
}

/**
 * Decodes an FM27 rev-60 binary set-piece stream back into structured routine data.
 */
export function decodeRev60RoutineStream(
  bytes: Uint8Array,
  category: SetPieceCategoryKey,
): FmfRev60RoutineData {
  const spec = SP_CATEGORY_SPECS[category];
  if (bytes.byteLength < 16) {
    throw new Error('Invalid rev-60 routine stream: too short');
  }
  if (bytes[0] !== 0x03 || bytes[1] !== 0x01) {
    throw new Error('Invalid rev-60 routine stream: stream prefix mismatch');
  }
  const expectedMagic = getStreamMagicBytes(spec.extension);
  if (!bytesEqual(bytes, 2, expectedMagic)) {
    throw new Error('Invalid rev-60 routine stream: stream magic mismatch');
  }
  const revision = readUint16LE(bytes, 6);
  if (revision !== FMF_REV60_STREAM_REVISION) {
    throw new Error(`Unsupported set-piece stream revision: ${revision} (expected 60)`);
  }

  let cursor = 8;
  let swing = 255;
  let strategy = 255;

  if (spec.hasSwing) {
    if (cursor >= bytes.byteLength) {
      throw new Error('Invalid rev-60 routine stream: truncated swing byte');
    }
    swing = bytes[cursor];
    cursor += 1;
  }
  if (spec.hasStrategy) {
    if (cursor >= bytes.byteLength) {
      throw new Error('Invalid rev-60 routine stream: truncated strategy byte');
    }
    strategy = bytes[cursor];
    cursor += 1;
  }

  const groups: number[][] = Array.from({ length: REV60_GROUP_COUNT }, () => []);
  const seenGroupIds = new Set<number>();
  for (let expectedGroup = 0; expectedGroup < REV60_GROUP_COUNT; expectedGroup += 1) {
    if (cursor + 2 > bytes.byteLength) {
      throw new Error(`Invalid rev-60 routine stream: truncated group ${expectedGroup} header`);
    }
    const groupId = bytes[cursor];
    const count = bytes[cursor + 1];
    cursor += 2;
    if (groupId >= REV60_GROUP_COUNT) {
      throw new Error(`Invalid rev-60 routine stream: out-of-range group id ${groupId}`);
    }
    if (seenGroupIds.has(groupId)) {
      throw new Error(`Invalid rev-60 routine stream: duplicate group id ${groupId}`);
    }
    seenGroupIds.add(groupId);
    if (count > 16 || cursor + count > bytes.byteLength) {
      throw new Error(`Invalid rev-60 routine stream: invalid group ${groupId} length ${count}`);
    }
    const tasks: number[] = [];
    for (let i = 0; i < count; i += 1) {
      tasks.push(bytes[cursor + i]);
    }
    cursor += count;
    groups[groupId] = tasks;
  }

  if (cursor >= bytes.byteLength) {
    throw new Error('Invalid rev-60 routine stream: truncated priority length');
  }
  const priorityLen = bytes[cursor];
  cursor += 1;
  if (priorityLen > REV60_GROUP_COUNT || cursor + priorityLen > bytes.byteLength) {
    throw new Error('Invalid rev-60 routine stream: truncated priority list');
  }
  const priority: number[] = [];
  for (let i = 0; i < priorityLen; i += 1) {
    priority.push(bytes[cursor + i]);
  }
  cursor += priorityLen;

  if (cursor >= bytes.byteLength) {
    throw new Error('Invalid rev-60 routine stream: truncated backups length');
  }
  const backupCount = bytes[cursor];
  cursor += 1;
  if (backupCount > 64 || cursor + backupCount * 3 > bytes.byteLength) {
    throw new Error('Invalid rev-60 routine stream: truncated backups list');
  }
  const backups = groups.map((g) => g.map(() => 0));
  for (let i = 0; i < backupCount; i += 1) {
    const g = bytes[cursor];
    const slotIdx = bytes[cursor + 1];
    const val = bytes[cursor + 2];
    cursor += 3;
    if (g < REV60_GROUP_COUNT && slotIdx < backups[g].length) {
      backups[g][slotIdx] = val;
    }
  }

  const nameRes = readLengthPrefixedString(bytes, cursor, 256);
  cursor = nameRes.nextCursor;

  if (cursor + 6 > bytes.byteLength) {
    throw new Error('Invalid rev-60 routine stream: truncated trailer');
  }
  const frequency = bytes[cursor];
  const sentinel = readUint32LE(bytes, cursor + 1);
  const opaqueFlags = bytes[cursor + 5];
  cursor += 6;
  if (sentinel !== REV60_NULL_SENTINEL) {
    throw new Error(
      `Invalid rev-60 routine stream: sentinel mismatch (0x${sentinel.toString(16)})`,
    );
  }
  if (cursor !== bytes.byteLength) {
    throw new Error(
      `Invalid rev-60 routine stream: unexpected trailing bytes (${bytes.byteLength - cursor} extra)`,
    );
  }

  return {
    category,
    handler: spec.handler,
    kind: spec.kind,
    name: nameRes.value || spec.label,
    swing,
    strategy,
    groups,
    priority,
    backups,
    frequency,
    opaqueFlags,
  };
}

export function formatRev60DeliveryLabel(data: FmfRev60RoutineData): string {
  const spec = SP_CATEGORY_SPECS[data.category];
  const swingText = data.swing === 0 ? 'Inswinger' : data.swing === 1 ? 'Outswinger' : '';

  let strategyText = '';
  if (spec.strategyKind === 'corner_target') {
    strategyText =
      data.strategy === 0
        ? 'Aim For Near Post'
        : data.strategy === 1
          ? 'Aim For Centre'
          : data.strategy === 2
            ? 'Aim For Far Post'
            : data.strategy === 3
              ? 'Play Short'
              : `Target #${data.strategy}`;
  } else if (spec.strategyKind === 'defensive_line') {
    strategyText =
      data.strategy === 0
        ? 'High Defensive Line'
        : data.strategy === 1
          ? 'Balanced Defensive Line'
          : 'Deep Defensive Line';
  } else if (spec.strategyKind === 'free_kick_risk') {
    strategyText =
      data.strategy === 0
        ? 'Direct Shot Focus'
        : data.strategy === 1
          ? 'Balanced Delivery'
          : 'Far-Post Overload';
  }

  if (swingText && strategyText) return `${swingText} · ${strategyText}`;
  if (swingText) return swingText;
  if (strategyText) return strategyText;
  return spec.label;
}

export function formatRev60TakerFootLabel(data: FmfRev60RoutineData): string {
  if (data.swing === 0) return 'Opposite (Inswing)';
  if (data.swing === 1) return 'Same Side (Outswing)';
  return 'Squad Specialist';
}

export function formatRev60FrequencyLabel(frequency: number): string {
  return FREQUENCY_LABELS[frequency] ?? `Weight ${frequency}`;
}

export function expandRev60Slots(data: FmfRev60RoutineData): DecodedFmfRoutineSlot[] {
  const orderedGroups = Array.from(
    new Set([
      ...data.priority.filter((g) => g >= 0 && g < REV60_GROUP_COUNT),
      ...Array.from({ length: REV60_GROUP_COUNT }, (_, g) => g),
    ]),
  );

  const slots: DecodedFmfRoutineSlot[] = [];
  for (const groupId of orderedGroups) {
    if (groupId < 0 || groupId >= REV60_GROUP_COUNT) continue;
    const tasks = data.groups[groupId] ?? [];
    const groupBackups = data.backups[groupId] ?? [];
    const prefix = ROLE_GROUP_PREFIXES[groupId] ?? 'R';
    const groupLabel = ROLE_GROUP_LABELS[groupId] ?? `Role Group ${groupId}`;
    for (let idx = 0; idx < tasks.length; idx += 1) {
      const taskId = tasks[idx];
      slots.push({
        slotCode: `${prefix}${idx + 1}`,
        groupId,
        groupLabel,
        taskId,
        instruction: TASK_ID_LABELS[taskId] ?? `FM27 Task #${taskId}`,
        backupTaskId: groupBackups[idx] ?? 0,
      });
    }
  }
  return slots;
}

interface ArchiveFileSpec {
  name: string;
  extension: string;
  rawBytes: Uint8Array;
}

interface ArchiveDirSpec {
  name: string;
  files: ArchiveFileSpec[];
  subdirs?: ArchiveDirSpec[];
}

interface TocFileEntry {
  name: string;
  extension: string;
  offset: number;
  storedSize: number;
  rawSize: number;
  mtime: number;
  ctime: number;
}

interface TocFolder {
  name: string;
  files: TocFileEntry[];
  subdirs: TocFolder[];
}

function encodeTocEntry(
  name: string,
  extension: string,
  offset: number,
  storedSize: number,
  rawSize: number,
  timestampSec: number,
): Uint8Array {
  const meta = new Uint8Array(40); // <QQQqq
  writeUint64LE(meta, 0, offset);
  writeUint64LE(meta, 8, storedSize);
  writeUint64LE(meta, 16, rawSize);
  writeUint64LE(meta, 24, timestampSec);
  writeUint64LE(meta, 32, timestampSec);
  return concatBytes([
    encodeLengthPrefixedString(name),
    encodeLengthPrefixedString(extension),
    meta,
  ]);
}

function buildFmfV8Archive(
  root: ArchiveDirSpec,
  timestampSec = Math.floor(Date.now() / 1000),
): Uint8Array {
  const chunks: Uint8Array[] = [];
  let bodyOffset = 0;

  const encodeFolder = (dir: ArchiveDirSpec): Uint8Array => {
    const parts: Uint8Array[] = [encodeLengthPrefixedString(dir.name)];
    const fileCountBuf = new Uint8Array(4);
    writeUint32LE(fileCountBuf, 0, dir.files.length);
    parts.push(fileCountBuf);

    for (const file of dir.files) {
      const stored = encodeZstdRawFrame(file.rawBytes);
      const entryOffset = bodyOffset;
      chunks.push(stored);
      bodyOffset += stored.byteLength;
      parts.push(
        encodeTocEntry(
          file.name,
          file.extension,
          entryOffset,
          stored.byteLength,
          file.rawBytes.byteLength,
          timestampSec,
        ),
      );
    }

    const subdirs = dir.subdirs ?? [];
    const subdirCountBuf = new Uint8Array(4);
    writeUint32LE(subdirCountBuf, 0, subdirs.length);
    parts.push(subdirCountBuf);

    for (const sub of subdirs) {
      parts.push(encodeFolder(sub));
    }

    return concatBytes(parts);
  };

  const tocBytes = encodeFolder(root);
  const body = concatBytes(chunks);
  const tocFrame = encodeZstdRawFrame(tocBytes);

  // 17-byte directory pointer: <QQB (toc_offset = 17 + body.length, body_offset = 17, flags = 3)
  const dirPointer = new Uint8Array(17);
  writeUint64LE(dirPointer, 0, 17 + body.byteLength);
  writeUint64LE(dirPointer, 8, 17);
  dirPointer[16] = 3;

  return concatBytes([FMF_V8_HEADER, dirPointer, body, FMF_V8_HEADER, tocFrame]);
}

function parseTocFolder(
  source: Uint8Array,
  cursor: number,
  depth: number,
  counter: { entries: number },
): { folder: TocFolder; nextCursor: number } {
  if (depth > MAX_TOC_DEPTH) {
    throw new Error('Invalid FMF v8 TOC: directory nesting too deep');
  }
  const nameRes = readLengthPrefixedString(source, cursor, 256);
  let pos = nameRes.nextCursor;

  if (pos + 4 > source.byteLength) {
    throw new Error('Invalid FMF v8 TOC: truncated file count');
  }
  const fileCount = readUint32LE(source, pos);
  pos += 4;
  if (fileCount > MAX_TOC_ENTRIES || counter.entries + fileCount > MAX_TOC_ENTRIES) {
    throw new Error(`Invalid FMF v8 TOC: file count ${fileCount} exceeds limit`);
  }

  const files: TocFileEntry[] = [];
  for (let i = 0; i < fileCount; i += 1) {
    const fName = readLengthPrefixedString(source, pos, 256);
    pos = fName.nextCursor;
    const fExt = readLengthPrefixedString(source, pos, 32);
    pos = fExt.nextCursor;
    if (pos + 40 > source.byteLength) {
      throw new Error('Invalid FMF v8 TOC: truncated file entry metadata');
    }
    const offset = readUint64LE(source, pos);
    const storedSize = readUint64LE(source, pos + 8);
    const rawSize = readUint64LE(source, pos + 16);
    const mtime = readUint64LE(source, pos + 24);
    const ctime = readUint64LE(source, pos + 32);
    pos += 40;
    counter.entries += 1;
    files.push({
      name: fName.value,
      extension: fExt.value,
      offset,
      storedSize,
      rawSize,
      mtime,
      ctime,
    });
  }

  if (pos + 4 > source.byteLength) {
    throw new Error('Invalid FMF v8 TOC: truncated subdirectory count');
  }
  const subdirCount = readUint32LE(source, pos);
  pos += 4;
  if (subdirCount > 16) {
    throw new Error(`Invalid FMF v8 TOC: subdirectory count ${subdirCount} exceeds limit`);
  }

  const subdirs: TocFolder[] = [];
  for (let i = 0; i < subdirCount; i += 1) {
    const sub = parseTocFolder(source, pos, depth + 1, counter);
    subdirs.push(sub.folder);
    pos = sub.nextCursor;
  }

  return {
    folder: {
      name: nameRes.value,
      files,
      subdirs,
    },
    nextCursor: pos,
  };
}

export interface SerializedFmfRoutineFile {
  filename: string;
  extension: SetPieceFmfExtension;
  handler: string;
  bytes: Uint8Array;
  mimeType: string;
}

/**
 * Serializes a single calibrated FM27 set-piece routine into a spec-compliant
 * FMF v8 binary archive (`.acspr`, `.dcspr`, `.afkspr`, `.dfkspr`, or `.tispr`).
 */
export function serializeSetPieceRoutineFmf(
  routine: SetPieceRoutine,
  clubName = 'Managed Club',
): SerializedFmfRoutineFile {
  const category = resolveRoutineCategory(routine);
  const spec = SP_CATEGORY_SPECS[category];
  const rev60Data = buildRev60RoutineData(routine, category);
  const rev60Payload = encodeRev60RoutineStream(rev60Data);
  const detailsPayload = buildAomDetails(
    spec.handler,
    rev60Data.name,
    `${clubName} · ${spec.label}`,
  );

  const bytes = buildFmfV8Archive({
    name: rev60Data.name,
    files: [
      {
        name: rev60Data.name,
        extension: spec.extension,
        rawBytes: rev60Payload,
      },
    ],
    subdirs: [
      {
        name: '_data',
        files: [
          {
            name: 'details',
            extension: '.aom',
            rawBytes: detailsPayload,
          },
        ],
      },
    ],
  });

  const filename = `${slugifyFileSegment(clubName)}-${slugifyFileSegment(routine.id)}${spec.extension}`;
  return {
    filename,
    extension: spec.extension,
    handler: spec.handler,
    bytes,
    mimeType: 'application/octet-stream',
  };
}

export interface SerializedFmfPackFile {
  filename: string;
  bytes: Uint8Array;
  mimeType: string;
  entries: SerializedFmfRoutineFile[];
}

/**
 * Serializes all calibrated set-piece routines into a combined FMF v8 pack
 * archive plus individual standalone FMF v8 routine file descriptors.
 */
export function serializeSetPiecePackFmf(
  routines: SetPieceRoutine[],
  clubName = 'Managed Club',
): SerializedFmfPackFile {
  const entries = routines.map((routine) => serializeSetPieceRoutineFmf(routine, clubName));
  const packTitle = `${clubName} Set Pieces Pack`;
  const rootFiles: ArchiveFileSpec[] = routines.map((routine, idx) => {
    const category = resolveRoutineCategory(routine);
    const spec = SP_CATEGORY_SPECS[category];
    const rev60Data = buildRev60RoutineData(routine, category);
    const categorySlug = category.replace(/_/g, '-');
    return {
      name: `${String(idx + 1).padStart(2, '0')}-${categorySlug}-${slugifyFileSegment(routine.id)}`,
      extension: spec.extension,
      rawBytes: encodeRev60RoutineStream(rev60Data),
    };
  });
  const detailsPayload = buildAomDetails(
    SET_PIECE_PACK_HANDLER,
    packTitle,
    `${clubName} · ${routines.length} calibrated set-piece routines`,
  );

  const bytes = buildFmfV8Archive({
    name: packTitle,
    files: rootFiles,
    subdirs: [
      {
        name: '_data',
        files: [
          {
            name: 'details',
            extension: '.aom',
            rawBytes: detailsPayload,
          },
        ],
      },
    ],
  });

  const filename = `${slugifyFileSegment(clubName)}-set-pieces-pack.fmf`;
  return {
    filename,
    bytes,
    mimeType: 'application/octet-stream',
    entries,
  };
}

export interface DecodedFmfRoutineEntry {
  entryName: string;
  category: SetPieceCategoryKey;
  categoryLabel: string;
  extension: SetPieceFmfExtension;
  title: string;
  deliveryLabel: string;
  takerFootLabel: string;
  frequency: number;
  frequencyLabel: string;
  routine: FmfRev60RoutineData;
  slots: DecodedFmfRoutineSlot[];
}

export interface DecodedFmfRoutineEntryError {
  entryName: string;
  extension: string;
  message: string;
}

export interface DecodedFmfV8Archive {
  version: number;
  revision: number;
  handler: string;
  category: SetPieceCategoryKey;
  categoryLabel: string;
  extension: SetPieceFmfExtension;
  title: string;
  description: string;
  deliveryLabel: string;
  takerFootLabel: string;
  frequency: number;
  frequencyLabel: string;
  routine: FmfRev60RoutineData;
  slots: DecodedFmfRoutineSlot[];
  isPack: boolean;
  entryCount: number;
  routines: DecodedFmfRoutineEntry[];
  entryErrors: DecodedFmfRoutineEntryError[];
}

export type FmfImportErrorReason =
  | 'file_too_large'
  | 'module_load_failed'
  | 'unsupported_version'
  | 'unsupported_handler'
  | 'missing_details'
  | 'empty_payload'
  | 'zstd_corrupt'
  | 'magic_mismatch'
  | 'invalid_group'
  | 'truncated_or_corrupt'
  | 'unknown';

const FMF_IMPORT_ERROR_RULES: ReadonlyArray<readonly [FmfImportErrorReason, RegExp]> = [
  ['file_too_large', /file size exceeds|exceeds.*mib/],
  [
    'module_load_failed',
    /failed to fetch dynamically imported module|loading chunk|module_load_failed/,
  ],
  [
    'unsupported_version',
    /unsupported (?:fmf version|set-piece stream revision|_data\/details\.aom version)/,
  ],
  ['unsupported_handler', /unsupported fmf routine handler/],
  ['missing_details', /_data\/details\.aom/],
  ['empty_payload', /no set-piece routine payload/],
  [
    'zstd_corrupt',
    /zstandard|zstd|declared fcs|block (?:type|size)|concatenated frames|content checksum|reserved header/,
  ],
  ['magic_mismatch', /(?:magic|stream prefix) mismatch/],
  ['invalid_group', /group id|invalid group/],
  [
    'truncated_or_corrupt',
    /too short|truncated|out of bounds|raw size mismatch|invalid body offset|trailing header|unexpected trailing bytes|sentinel mismatch|directory nesting|exceeds (?:limit|cap)/,
  ],
];

const DEFAULT_FMF_IMPORT_ERROR =
  'Could not read this set-piece file. Make sure it is a valid FM27 routine or pack exported from Football Manager.';

const FMF_IMPORT_ERROR_MESSAGES: Partial<Readonly<Record<FmfImportErrorReason, string>>> = {
  file_too_large:
    'This file is too large to import as a set-piece routine. Export a standard set-piece file from Football Manager and try again.',
  unsupported_version:
    'This set-piece file uses an unsupported Football Manager format version. Export the routine from FM27 and try again.',
  unsupported_handler:
    'This Football Manager file is not a supported set-piece routine or pack. Choose a corners, free-kick, throw-in, or set-piece pack file.',
  missing_details:
    'This file is missing required Football Manager set-piece details. Export the routine again from Football Manager.',
  empty_payload:
    'No set-piece routines were found inside this file. Choose a file that contains at least one exported routine.',
  zstd_corrupt:
    'This set-piece file could not be unpacked because its compressed data is damaged. Export a fresh copy from Football Manager.',
  magic_mismatch:
    'This file is not a recognised FM27 set-piece routine. Choose a routine or pack exported from Football Manager.',
  invalid_group:
    'This set-piece file contains invalid role assignments and could not be read. Export a fresh copy from Football Manager.',
  truncated_or_corrupt:
    'This set-piece file appears to be incomplete or corrupted. Export it again from Football Manager and try again.',
};

/**
 * Classifies low-level FMF archive, Zstandard, and binary stream parser errors
 * into a closed allow-listed telemetry reason enum without exposing raw text.
 */
export function classifyFmfImportError(error: unknown): FmfImportErrorReason {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  const normalized = raw.trim().toLowerCase();
  if (!normalized) return 'unknown';
  for (const [reason, pattern] of FMF_IMPORT_ERROR_RULES) {
    if (pattern.test(normalized)) return reason;
  }
  return 'unknown';
}

/**
 * Maps low-level FMF archive, Zstandard, and binary stream parser errors into
 * plain-English manager-facing messages with clear recovery guidance.
 */
export function formatFmfImportError(error: unknown): string {
  return FMF_IMPORT_ERROR_MESSAGES[classifyFmfImportError(error)] ?? DEFAULT_FMF_IMPORT_ERROR;
}

function candidateCategoriesForExtension(extension: string, entryName = ''): SetPieceCategoryKey[] {
  const ext = extension.toLowerCase();
  const matches = (Object.values(SP_CATEGORY_SPECS) as SetPieceCategorySpec[])
    .filter((spec) => spec.extension === ext)
    .map((spec) => spec.category);
  if (matches.length <= 1) {
    return matches.length === 1 ? matches : ['attacking_corners'];
  }
  const normalizedName = entryName.toLowerCase();
  const exactSlugHinted = matches
    .map((category) => {
      const slug = category.replace(/_/g, '-');
      const slugIdx = normalizedName.indexOf(slug);
      const rawIdx = normalizedName.indexOf(category);
      const pos =
        slugIdx >= 0 && rawIdx >= 0 ? Math.min(slugIdx, rawIdx) : slugIdx >= 0 ? slugIdx : rawIdx;
      return { category, pos };
    })
    .filter((item) => item.pos >= 0)
    .sort((a, b) => a.pos - b.pos)
    .map((item) => item.category);
  const specificHinted = matches.filter((category) => {
    if (
      category.endsWith('_indirect') &&
      (normalizedName.includes('indirect') || normalizedName.includes('deep'))
    ) {
      return true;
    }
    if (category.endsWith('_wide') && normalizedName.includes('wide')) return true;
    if (
      category.endsWith('_direct') &&
      normalizedName.includes('direct') &&
      !normalizedName.includes('indirect')
    ) {
      return true;
    }
    return false;
  });
  const phaseHinted = matches.filter((category) => {
    if (category.startsWith('defending_') && normalizedName.includes('defend')) return true;
    if (category.startsWith('attacking_') && normalizedName.includes('attack')) return true;
    return false;
  });
  return Array.from(new Set([...exactSlugHinted, ...specificHinted, ...phaseHinted, ...matches]));
}

function readArchiveChunk(
  archive: Uint8Array,
  bodyStart: number,
  bodyEnd: number,
  entry: TocFileEntry,
): Uint8Array {
  if (entry.offset > bodyEnd - bodyStart || entry.storedSize > bodyEnd - bodyStart - entry.offset) {
    throw new Error(`Invalid FMF v8 archive: entry "${entry.name}" chunk out of bounds`);
  }
  const chunkStart = bodyStart + entry.offset;
  const chunkSlice = archive.subarray(chunkStart, chunkStart + entry.storedSize);
  const decoded = decodeZstdFrame(chunkSlice, {
    maxFrameBytes: MAX_ZSTD_FRAME_BYTES,
    maxDecompressedBytes: MAX_ZSTD_DECOMPRESSED_BYTES,
  });
  if (entry.rawSize > 0 && decoded.byteLength !== entry.rawSize) {
    throw new Error(
      `Invalid FMF v8 archive: entry "${entry.name}" raw size mismatch (${decoded.byteLength} !== ${entry.rawSize})`,
    );
  }
  return decoded;
}

function decodeArchiveRoutineEntry(
  bytes: Uint8Array,
  bodyStart: number,
  trailingHeaderStart: number,
  entry: TocFileEntry,
  mappedCategory: SetPieceCategoryKey | undefined,
): DecodedFmfRoutineEntry {
  const payloadBytes = readArchiveChunk(bytes, bodyStart, trailingHeaderStart, entry);

  let resolvedCategory: SetPieceCategoryKey;
  let routine: FmfRev60RoutineData;
  if (mappedCategory) {
    resolvedCategory = mappedCategory;
    routine = decodeRev60RoutineStream(payloadBytes, resolvedCategory);
  } else {
    const candidates = candidateCategoriesForExtension(entry.extension, entry.name);
    let decodedRoutine: FmfRev60RoutineData | null = null;
    let decodedCategory: SetPieceCategoryKey = candidates[0];
    let lastError: unknown = null;
    for (const candidate of candidates) {
      try {
        decodedRoutine = decodeRev60RoutineStream(payloadBytes, candidate);
        decodedCategory = candidate;
        break;
      } catch (error) {
        lastError = error;
      }
    }
    if (!decodedRoutine) {
      throw lastError instanceof Error
        ? lastError
        : new Error('Invalid FMF v8 archive: unable to decode set-piece routine stream');
    }
    resolvedCategory = decodedCategory;
    routine = decodedRoutine;
  }

  const spec = SP_CATEGORY_SPECS[resolvedCategory];
  const slots = expandRev60Slots(routine);
  return {
    entryName: entry.name,
    category: resolvedCategory,
    categoryLabel: spec.label,
    extension: spec.extension,
    title: routine.name || entry.name || spec.label,
    deliveryLabel: formatRev60DeliveryLabel(routine),
    takerFootLabel: formatRev60TakerFootLabel(routine),
    frequency: routine.frequency,
    frequencyLabel: formatRev60FrequencyLabel(routine.frequency),
    routine,
    slots,
  };
}

/**
 * Parses and validates a standard FM27 FMF v8 set-piece archive (compressed or
 * raw-block Zstandard frames) offline in the browser.
 */
export function parseFmfV8Archive(bytes: Uint8Array): DecodedFmfV8Archive {
  if (bytes.byteLength > MAX_FMF_ARCHIVE_BYTES) {
    throw new Error(
      `Invalid FMF v8 archive: file size exceeds ${Math.round(MAX_FMF_ARCHIVE_BYTES / (1024 * 1024))} MiB limit`,
    );
  }
  // Minimum: 9-byte header + 17-byte dir pointer + 9-byte trailing header + 8-byte zstd TOC
  if (bytes.byteLength < 43) {
    throw new Error('Invalid FMF v8 archive: file is too short');
  }
  if (!bytesEqual(bytes, 0, FMF_V8_MAGIC)) {
    throw new Error('Invalid FMF v8 archive: magic mismatch');
  }
  const version = readUint16LE(bytes, 6);
  if (version !== FMF_V8_VERSION || bytes[8] !== 0) {
    throw new Error(`Unsupported FMF version: ${version}`);
  }

  const tocOffsetRel = readUint64LE(bytes, 9);
  const bodyOffsetRel = readUint64LE(bytes, 17);
  const bodyStart = 9 + bodyOffsetRel;
  const trailingHeaderStart = 9 + tocOffsetRel;

  if (bodyOffsetRel < 17 || bodyStart > bytes.byteLength) {
    throw new Error('Invalid FMF v8 archive: invalid body offset');
  }
  if (
    trailingHeaderStart < bodyStart ||
    trailingHeaderStart + FMF_V8_HEADER.byteLength >= bytes.byteLength
  ) {
    throw new Error('Invalid FMF v8 archive: directory pointer out of bounds');
  }
  if (!bytesEqual(bytes, trailingHeaderStart, FMF_V8_HEADER)) {
    throw new Error('Invalid FMF v8 archive: trailing header mismatch');
  }

  const tocFrame = bytes.subarray(trailingHeaderStart + FMF_V8_HEADER.byteLength);
  const tocBytes = decodeZstdFrame(tocFrame, {
    maxFrameBytes: MAX_ZSTD_FRAME_BYTES,
    maxDecompressedBytes: MAX_ZSTD_DECOMPRESSED_BYTES,
  });

  const { folder: rootFolder } = parseTocFolder(tocBytes, 0, 0, { entries: 0 });

  // Locate _data/details.aom
  const dataDir = rootFolder.subdirs.find((d) => d.name === '_data');
  const detailsEntry = dataDir?.files.find((f) => f.name === 'details');
  if (!detailsEntry) {
    throw new Error('Invalid FMF v8 archive: missing _data/details.aom metadata');
  }
  const detailsBytes = readArchiveChunk(bytes, bodyStart, trailingHeaderStart, detailsEntry);
  const details = parseAomDetails(detailsBytes);

  const isPack = details.handler === SET_PIECE_PACK_HANDLER;
  const mappedCategory = SP_HANDLER_TO_CATEGORY[details.handler];
  if (!mappedCategory && !isPack) {
    throw new Error(`Unsupported FMF routine handler: ${details.handler}`);
  }

  // Locate all non-image routine entries in root folder
  const routineEntries = rootFolder.files.filter(
    (f) => f.name !== 'image' && f.extension.toLowerCase() !== '.aom',
  );
  if (routineEntries.length === 0) {
    throw new Error('Invalid FMF v8 archive: no set-piece routine payload found');
  }

  const routines: DecodedFmfRoutineEntry[] = [];
  const entryErrors: DecodedFmfRoutineEntryError[] = [];
  let firstRawError: unknown = null;

  for (const entry of routineEntries) {
    try {
      const decodedEntry = decodeArchiveRoutineEntry(
        bytes,
        bodyStart,
        trailingHeaderStart,
        entry,
        mappedCategory,
      );
      routines.push(decodedEntry);
    } catch (error) {
      if (!isPack && routineEntries.length === 1) {
        throw error;
      }
      if (!firstRawError) {
        firstRawError = error;
      }
      entryErrors.push({
        entryName: entry.name,
        extension: entry.extension,
        message: formatFmfImportError(error),
      });
    }
  }

  if (routines.length === 0) {
    throw firstRawError instanceof Error
      ? firstRawError
      : new Error('Invalid FMF v8 archive: unable to decode set-piece routine stream');
  }

  const primary = routines[0];

  return {
    version: FMF_V8_VERSION,
    revision: FMF_REV60_STREAM_REVISION,
    handler: details.handler,
    category: primary.category,
    categoryLabel: primary.categoryLabel,
    extension: primary.extension,
    title: details.title || primary.routine.name || rootFolder.name,
    description: details.description,
    deliveryLabel: primary.deliveryLabel,
    takerFootLabel: primary.takerFootLabel,
    frequency: primary.frequency,
    frequencyLabel: primary.frequencyLabel,
    routine: primary.routine,
    slots: primary.slots,
    isPack,
    entryCount: routineEntries.length,
    routines,
    entryErrors,
  };
}

export interface ImportedRoutineAuditRow {
  slotCode: string;
  roleGroup: string;
  instruction: string;
  specialistName: string;
  visibleMetrics: string;
  status: 'match' | 'gap';
  fitReason: string;
}

export interface ImportedRoutineEntryAudit {
  entryName: string;
  category: SetPieceCategoryKey;
  categoryLabel: string;
  extension: SetPieceFmfExtension;
  title: string;
  deliveryLabel: string;
  takerFootLabel: string;
  frequency: number;
  frequencyLabel: string;
  matchedCount: number;
  gapCount: number;
  totalSlots: number;
  rows: ImportedRoutineAuditRow[];
}

export interface ImportedRoutineAuditResult {
  archive: DecodedFmfV8Archive;
  filename: string;
  matchedCount: number;
  gapCount: number;
  totalSlots: number;
  rows: ImportedRoutineAuditRow[];
  routines: ImportedRoutineEntryAudit[];
  entryErrors: DecodedFmfRoutineEntryError[];
  totalMatchedCount: number;
  totalGapCount: number;
  totalPackSlots: number;
}

function normalizeAssignedPlayerKey(name: string): string {
  return name.trim().toLowerCase();
}

function formatAuditAttr(value: number | null): string {
  return value !== null ? String(value) : MISSING_VALUE;
}

function auditSingleRoutineSlots(
  slots: DecodedFmfRoutineSlot[],
  category: SetPieceCategoryKey,
  specialists: UncappedSetPieceSpecialists,
): ImportedRoutineAuditRow[] {
  const assignedPlayers = new Set<string>();

  const pickNextAvailable = <T extends { name: string }>(
    pool: readonly T[],
  ): { pick: T | null; exhaustedPool: boolean } => {
    if (pool.length === 0) {
      return { pick: null, exhaustedPool: false };
    }
    for (const candidate of pool) {
      const key = normalizeAssignedPlayerKey(candidate.name);
      if (!assignedPlayers.has(key)) {
        assignedPlayers.add(key);
        return { pick: candidate, exhaustedPool: false };
      }
    }
    return { pick: null, exhaustedPool: true };
  };

  const makeRow = (
    slot: DecodedFmfRoutineSlot,
    specialistName: string,
    visibleMetrics: string,
    status: 'match' | 'gap',
    fitReason: string,
  ): ImportedRoutineAuditRow => ({
    slotCode: slot.slotCode,
    roleGroup: slot.groupLabel,
    instruction: slot.instruction,
    specialistName,
    visibleMetrics,
    status,
    fitReason,
  });

  const makeUnassigned = (
    slot: DecodedFmfRoutineSlot,
    exhaustedPool: boolean,
    emptyMetrics: string,
    exhaustedRole: string,
    emptyReason: string,
  ): ImportedRoutineAuditRow =>
    makeRow(
      slot,
      'Unassigned',
      exhaustedPool ? 'Squad depth shortage' : emptyMetrics,
      'gap',
      exhaustedPool
        ? `All eligible ${exhaustedRole} are already assigned to other slots in this routine`
        : emptyReason,
    );

  const makePairAudit = (
    slot: DecodedFmfRoutineSlot,
    name: string,
    l1: string,
    v1: number | null,
    l2: string,
    v2: number | null,
    missingReason: string,
    matchReason: string,
    gapReason: string,
  ): ImportedRoutineAuditRow => {
    const metrics = `${l1} ${formatAuditAttr(v1)}, ${l2} ${formatAuditAttr(v2)}`;
    if (v1 === null || v2 === null) {
      return makeRow(slot, name, metrics, 'gap', missingReason);
    }
    const isMatch = (v1 + v2) / 2 >= 14;
    return makeRow(
      slot,
      name,
      metrics,
      isMatch ? 'match' : 'gap',
      isMatch ? matchReason : gapReason,
    );
  };

  return slots.map((slot) => {
    // Select specialist pool by role group strictly using visible 1-20 attributes.
    // Assignment tracking is shared across the entire routine so no player fills
    // two simultaneous slots, including shared pools (0/6 aerial, 3/7 recovery).
    if (slot.groupId === 0 || slot.groupId === 6) {
      const { pick, exhaustedPool } = pickNextAvailable(specialists.aerialThreats);
      if (!pick) {
        return makeUnassigned(
          slot,
          exhaustedPool,
          'No aerial specialist',
          'aerial specialists',
          'No outfield aerial threat available in squad',
        );
      }
      return makePairAudit(
        slot,
        pick.name,
        'JR',
        pick.jumpingReach,
        'Hdr',
        pick.heading,
        'Missing decoded aerial attributes (JR/Hdr)',
        'Strong aerial fit (JR/Hdr >= 14)',
        'Aerial gap (JR/Hdr < 14)',
      );
    }

    if (slot.groupId === 3 || slot.groupId === 7) {
      const { pick, exhaustedPool } = pickNextAvailable(specialists.recoveryDefenders);
      if (!pick) {
        return makeUnassigned(
          slot,
          exhaustedPool,
          'No recovery defender',
          'recovery defenders',
          'No recovery defender available in squad',
        );
      }
      return makePairAudit(
        slot,
        pick.name,
        'Pac',
        pick.pace,
        'Acc',
        pick.acceleration,
        'Missing decoded recovery pace attributes (Pac/Acc)',
        'Strong recovery pace (Pac/Acc >= 14)',
        'Recovery pace gap (< 14)',
      );
    }

    if (slot.groupId === 4) {
      const { pick, exhaustedPool } = pickNextAvailable(specialists.defensiveMarkers);
      if (!pick) {
        return makeUnassigned(
          slot,
          exhaustedPool,
          'No marker',
          'defensive markers',
          'No defensive marker available in squad',
        );
      }
      return makePairAudit(
        slot,
        pick.name,
        'Mrk',
        pick.marking,
        'Pos',
        pick.positioning,
        'Missing decoded marking attributes (Mrk/Pos)',
        'Strong marking fit (Mrk/Pos >= 14)',
        'Marking gap (< 14)',
      );
    }

    if (slot.groupId === 5) {
      if (category === 'attacking_throw_ins' || category === 'defending_throw_ins') {
        const { pick, exhaustedPool } = pickNextAvailable(specialists.longThrowTakers);
        if (pick) {
          const metrics = `LTh ${formatAuditAttr(pick.longThrows)}, Str ${formatAuditAttr(pick.strength)}`;
          if (pick.longThrows === null) {
            return makeRow(
              slot,
              pick.name,
              metrics,
              'gap',
              'Missing decoded long-throw attribute (LTh)',
            );
          }
          const isMatch = pick.longThrows >= 14;
          return makeRow(
            slot,
            pick.name,
            metrics,
            isMatch ? 'match' : 'gap',
            isMatch ? 'Long-throw specialist (LTh >= 14)' : 'Limited long throw (< 14)',
          );
        }
        if (exhaustedPool) {
          return makeUnassigned(slot, true, '', 'long-throw specialists', '');
        }
      }
      const deliveryPool = [...specialists.rightFootTakers, ...specialists.leftFootTakers];
      const { pick, exhaustedPool } = pickNextAvailable(deliveryPool);
      if (pick) {
        return makePairAudit(
          slot,
          pick.name,
          'Cor',
          pick.corners,
          'Cro',
          pick.crossing,
          'Missing decoded delivery attributes (Cor/Cro)',
          'Strong delivery specialist (>= 14)',
          'Delivery attribute gap (< 14)',
        );
      }
      return makeUnassigned(
        slot,
        exhaustedPool,
        'No delivery specialist',
        'set-piece takers',
        'No delivery specialist available in squad',
      );
    }

    // Group 1 (Box Threat) / Group 2 (Creator): use direct/wide FK technical specialists
    const techPool: ReadonlyArray<
      | (typeof specialists.directFreeKickTakers)[number]
      | (typeof specialists.wideFreeKickTakers)[number]
    > = slot.groupId === 1 ? specialists.directFreeKickTakers : specialists.wideFreeKickTakers;
    const { pick, exhaustedPool } = pickNextAvailable(techPool);
    if (!pick) {
      return makeUnassigned(
        slot,
        exhaustedPool,
        'No technical specialist',
        'technical specialists',
        'No squad specialist available for this slot',
      );
    }
    if ('longShots' in pick) {
      return makePairAudit(
        slot,
        pick.name,
        'LSh',
        pick.longShots,
        'Tec',
        pick.technique,
        'Missing decoded edge-of-box attributes (LSh/Tec)',
        'Strong edge-of-box threat (>= 14)',
        'Edge-of-box gap (< 14)',
      );
    }
    return makePairAudit(
      slot,
      pick.name,
      'Pas',
      pick.passing,
      'Cro',
      pick.crossing,
      'Missing decoded creator attributes (Pas/Cro)',
      'Strong creator fit (>= 14)',
      'Creator attribute gap (< 14)',
    );
  });
}

/**
 * Audits a decoded FMF v8 routine (or multi-routine pack) against the current
 * squad's calibrated visible-attribute specialists (read-only, zero raw CA/PA).
 */
export function auditImportedFmfRoutine(
  archive: DecodedFmfV8Archive,
  players: PlayerRecord[],
  filename: string,
): ImportedRoutineAuditResult {
  const specialists = rankSetPieceSpecialists(players);
  const sourceEntries: DecodedFmfRoutineEntry[] =
    archive.routines && archive.routines.length > 0
      ? archive.routines
      : [
          {
            entryName: archive.title || archive.categoryLabel,
            category: archive.category,
            categoryLabel: archive.categoryLabel,
            extension: archive.extension,
            title: archive.title,
            deliveryLabel: archive.deliveryLabel,
            takerFootLabel: archive.takerFootLabel,
            frequency: archive.frequency,
            frequencyLabel: archive.frequencyLabel,
            routine: archive.routine,
            slots: archive.slots,
          },
        ];

  const routines: ImportedRoutineEntryAudit[] = sourceEntries.map((entry) => {
    const rows = auditSingleRoutineSlots(entry.slots, entry.category, specialists);
    const matchedCount = rows.filter((r) => r.status === 'match').length;
    return {
      entryName: entry.entryName,
      category: entry.category,
      categoryLabel: entry.categoryLabel,
      extension: entry.extension,
      title: entry.title,
      deliveryLabel: entry.deliveryLabel,
      takerFootLabel: entry.takerFootLabel,
      frequency: entry.frequency,
      frequencyLabel: entry.frequencyLabel,
      matchedCount,
      gapCount: rows.length - matchedCount,
      totalSlots: rows.length,
      rows,
    };
  });

  const primary = routines[0];
  const totalMatchedCount = routines.reduce((acc, item) => acc + item.matchedCount, 0);
  const totalPackSlots = routines.reduce((acc, item) => acc + item.totalSlots, 0);

  return {
    archive,
    filename,
    matchedCount: primary?.matchedCount ?? 0,
    gapCount: primary?.gapCount ?? 0,
    totalSlots: primary?.totalSlots ?? 0,
    rows: primary?.rows ?? [],
    routines,
    entryErrors: archive.entryErrors ?? [],
    totalMatchedCount,
    totalGapCount: totalPackSlots - totalMatchedCount,
    totalPackSlots,
  };
}

/**
 * Triggers a client-side browser download for a serialized FMF v8 binary file.
 */
export function triggerFmfDownload(filename: string, bytes: Uint8Array): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
