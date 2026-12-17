/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Pure TypeScript FM27 FMF v8 binary set-piece routine serializer (R371).
 * Produces standalone `.acspr`, `.dcspr`, `.afkspr`, `.dfkspr`, and `.tispr`
 * archives with RFC 8878 Zstandard raw-block framing offline in the browser,
 * using visible 1-20 routine assignments only (zero raw CA/PA, zero live hooks).
 */

import type { SetPieceCategoryKey, SetPieceFmfExtension, SetPieceRoutine } from '../types/fm27';

/** FMF v8 file magic prefix: `\x02\x01fmf.` */
export const FMF_V8_MAGIC = new Uint8Array([0x02, 0x01, 0x66, 0x6d, 0x66, 0x2e]);
export const FMF_V8_VERSION = 8;
/** RFC 8878 Zstandard frame magic number (0xFD2FB528 little-endian). */
export const ZSTD_MAGIC = new Uint8Array([0x28, 0xb5, 0x2f, 0xfd]);
/** Maximum RFC 8878 raw block size (128 KiB). */
const ZSTD_MAX_RAW_BLOCK_SIZE = 128 * 1024;

export const SP_EXTENSIONS: Readonly<Record<SetPieceCategoryKey, SetPieceFmfExtension>> = {
  attacking_corners: '.acspr',
  defending_corners: '.dcspr',
  attacking_fk_direct: '.afkspr',
  attacking_fk_wide: '.afkspr',
  attacking_fk_indirect: '.afkspr',
  defending_fk_direct: '.dfkspr',
  defending_fk_wide: '.dfkspr',
  defending_fk_indirect: '.dfkspr',
  attacking_throw_ins: '.tispr',
  defending_throw_ins: '.tispr',
};

export const SP_HANDLERS: Readonly<Record<SetPieceCategoryKey, string>> = {
  attacking_corners: 'acspr',
  defending_corners: 'dcspr',
  attacking_fk_direct: 'afkspr',
  attacking_fk_wide: 'afkspr',
  attacking_fk_indirect: 'afkspr',
  defending_fk_direct: 'dfkspr',
  defending_fk_wide: 'dfkspr',
  defending_fk_indirect: 'dfkspr',
  attacking_throw_ins: 'tispr',
  defending_throw_ins: 'tispr',
};

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder('utf-8');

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

/**
 * Encodes arbitrary bytes into a standards-compliant RFC 8878 Zstandard frame
 * using single-segment raw (uncompressed) data blocks.
 */
export function encodeZstdRawFrame(payload: Uint8Array): Uint8Array {
  const totalLen = payload.byteLength;
  const blockCount = Math.max(1, Math.ceil(totalLen / ZSTD_MAX_RAW_BLOCK_SIZE));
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
    const blockSize = Math.min(remaining, ZSTD_MAX_RAW_BLOCK_SIZE);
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

/**
 * Decodes an RFC 8878 Zstandard raw-block frame emitted by `encodeZstdRawFrame`.
 * Validates magic bytes, header descriptor, content size, and block boundaries.
 */
export function decodeZstdRawFrame(frame: Uint8Array): Uint8Array {
  if (frame.byteLength < 12) {
    throw new Error('Invalid Zstandard frame: too short');
  }
  for (let i = 0; i < 4; i += 1) {
    if (frame[i] !== ZSTD_MAGIC[i]) {
      throw new Error('Invalid Zstandard frame: magic mismatch');
    }
  }
  const fhd = frame[4];
  if (fhd !== 0xa0) {
    throw new Error(`Unsupported Zstandard frame header descriptor: 0x${fhd.toString(16)}`);
  }
  const expectedSize = readUint32LE(frame, 5);
  if (expectedSize > frame.byteLength - 12) {
    throw new Error('Invalid Zstandard frame: declared content size exceeds frame length');
  }
  const out = new Uint8Array(expectedSize);
  let srcPos = 9;
  let dstPos = 0;
  let reachedLast = false;

  while (srcPos < frame.byteLength) {
    if (srcPos + 3 > frame.byteLength) {
      throw new Error('Invalid Zstandard frame: truncated block header');
    }
    const header24 = (frame[srcPos] | (frame[srcPos + 1] << 8) | (frame[srcPos + 2] << 16)) >>> 0;
    srcPos += 3;
    const isLast = (header24 & 1) === 1;
    const blockType = (header24 >>> 1) & 3;
    const blockSize = header24 >>> 3;
    if (blockType !== 0) {
      throw new Error(`Unsupported Zstandard block type: ${blockType}`);
    }
    if (srcPos + blockSize > frame.byteLength) {
      throw new Error('Invalid Zstandard frame: truncated block payload');
    }
    if (dstPos + blockSize > expectedSize) {
      throw new Error('Invalid Zstandard frame: payload exceeds declared content size');
    }
    out.set(frame.subarray(srcPos, srcPos + blockSize), dstPos);
    srcPos += blockSize;
    dstPos += blockSize;
    if (isLast) {
      reachedLast = true;
      break;
    }
  }

  if (!reachedLast || dstPos !== expectedSize) {
    throw new Error('Invalid Zstandard frame: incomplete content');
  }
  return out;
}

function resolveRoutineCategory(routine: SetPieceRoutine): SetPieceCategoryKey {
  if (routine.category) return routine.category;
  if (routine.id === 'defending-corners') return 'defending_corners';
  return 'attacking_corners';
}

export function getFmfExtensionForCategory(category: SetPieceCategoryKey): SetPieceFmfExtension {
  return SP_EXTENSIONS[category];
}

function slugifyFileSegment(value: string): string {
  const cleaned = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'routine';
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildRoutineXmlRecord(
  routine: SetPieceRoutine,
  category: SetPieceCategoryKey,
  clubName: string,
  includeXmlDeclaration = true,
): string {
  const handler = SP_HANDLERS[category];
  const assignmentsXml = routine.assignments
    .map(
      (a, idx) =>
        `    <record index="${idx}" slot="${escapeXml(a.code)}" role="${escapeXml(a.role)}" specialist="${escapeXml(a.player)}" instruction="${escapeXml(a.instruction)}" />`,
    )
    .join('\n');

  return [
    ...(includeXmlDeclaration ? ['<?xml version="1.0" encoding="utf-8"?>'] : []),
    `<record format="fmf_v8" handler="${handler}" category="${category}">`,
    `  <string id="club" value="${escapeXml(clubName)}" />`,
    `  <string id="routine_id" value="${escapeXml(routine.id)}" />`,
    `  <string id="name" value="${escapeXml(routine.name)}" />`,
    `  <string id="delivery" value="${escapeXml(routine.delivery)}" />`,
    `  <string id="left_taker" value="${escapeXml(routine.leftTaker)}" />`,
    `  <string id="right_taker" value="${escapeXml(routine.rightTaker)}" />`,
    `  <string id="notes" value="${escapeXml(routine.auditNote)}" />`,
    '  <list id="assignments">',
    assignmentsXml,
    '  </list>',
    '</record>',
  ].join('\n');
}

function wrapFmfV8Archive(handlerTag: string, payloadBytes: Uint8Array): Uint8Array {
  const handlerBytes = TEXT_ENCODER.encode(handlerTag);
  // Inner record: [handlerLen u16 LE][handler ASCII][payloadLen u32 LE][payload]
  const inner = new Uint8Array(2 + handlerBytes.byteLength + 4 + payloadBytes.byteLength);
  inner[0] = handlerBytes.byteLength & 0xff;
  inner[1] = (handlerBytes.byteLength >>> 8) & 0xff;
  inner.set(handlerBytes, 2);
  writeUint32LE(inner, 2 + handlerBytes.byteLength, payloadBytes.byteLength);
  inner.set(payloadBytes, 2 + handlerBytes.byteLength + 4);

  const zstdFrame = encodeZstdRawFrame(inner);
  // FMF v8 outer container:
  // [0..5]  FMF_V8_MAGIC (\x02\x01fmf.)
  // [6..9]  version = 8 (u32 LE)
  // [10..13] uncompressed inner size (u32 LE)
  // [14..17] compressed Zstd frame size (u32 LE)
  // [18..]  RFC 8878 Zstandard frame
  const headerSize = 18;
  const archive = new Uint8Array(headerSize + zstdFrame.byteLength);
  archive.set(FMF_V8_MAGIC, 0);
  writeUint32LE(archive, 6, FMF_V8_VERSION);
  writeUint32LE(archive, 10, inner.byteLength);
  writeUint32LE(archive, 14, zstdFrame.byteLength);
  archive.set(zstdFrame, headerSize);
  return archive;
}

export interface SerializedFmfRoutineFile {
  filename: string;
  extension: SetPieceFmfExtension;
  handler: string;
  bytes: Uint8Array;
  mimeType: string;
}

/**
 * Serializes a single calibrated FM27 set-piece routine into a standalone
 * FMF v8 binary archive with its category-specific extension (`.acspr`,
 * `.dcspr`, `.afkspr`, `.dfkspr`, or `.tispr`).
 */
export function serializeSetPieceRoutineFmf(
  routine: SetPieceRoutine,
  clubName = 'Managed Club',
): SerializedFmfRoutineFile {
  const category = resolveRoutineCategory(routine);
  const extension = SP_EXTENSIONS[category];
  const handler = SP_HANDLERS[category];
  const xml = buildRoutineXmlRecord(routine, category, clubName);
  const payloadBytes = TEXT_ENCODER.encode(xml);
  const bytes = wrapFmfV8Archive(handler, payloadBytes);
  const filename = `${slugifyFileSegment(clubName)}-${slugifyFileSegment(routine.id)}${extension}`;
  return {
    filename,
    extension,
    handler,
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
 * archive plus individual routine file descriptors.
 */
export function serializeSetPiecePackFmf(
  routines: SetPieceRoutine[],
  clubName = 'Managed Club',
): SerializedFmfPackFile {
  const entries = routines.map((routine) => serializeSetPieceRoutineFmf(routine, clubName));
  const packXml = [
    '<?xml version="1.0" encoding="utf-8"?>',
    `<record format="fmf_v8" handler="set_piece_pack" count="${routines.length}">`,
    `  <string id="club" value="${escapeXml(clubName)}" />`,
    '  <list id="routines">',
    ...routines.map((routine) => {
      const category = resolveRoutineCategory(routine);
      return buildRoutineXmlRecord(routine, category, clubName, false);
    }),
    '  </list>',
    '</record>',
  ].join('\n');
  const bytes = wrapFmfV8Archive('sp_pack', TEXT_ENCODER.encode(packXml));
  const filename = `${slugifyFileSegment(clubName)}-set-pieces-pack.fmf`;
  return {
    filename,
    bytes,
    mimeType: 'application/octet-stream',
    entries,
  };
}

export interface DecodedFmfV8Archive {
  version: number;
  handler: string;
  uncompressedSize: number;
  compressedSize: number;
  payloadText: string;
}

/**
 * Parses and verifies an FMF v8 archive produced by `serializeSetPieceRoutineFmf`
 * or `serializeSetPiecePackFmf`.
 */
export function parseFmfV8Archive(bytes: Uint8Array): DecodedFmfV8Archive {
  if (bytes.byteLength < 30) {
    throw new Error('Invalid FMF v8 archive: too short');
  }
  for (let i = 0; i < FMF_V8_MAGIC.byteLength; i += 1) {
    if (bytes[i] !== FMF_V8_MAGIC[i]) {
      throw new Error('Invalid FMF v8 archive: magic mismatch');
    }
  }
  const version = readUint32LE(bytes, 6);
  if (version !== FMF_V8_VERSION) {
    throw new Error(`Unsupported FMF version: ${version}`);
  }
  const uncompressedSize = readUint32LE(bytes, 10);
  const compressedSize = readUint32LE(bytes, 14);
  if (18 + compressedSize > bytes.byteLength) {
    throw new Error('Invalid FMF v8 archive: truncated compressed frame');
  }
  const frame = bytes.subarray(18, 18 + compressedSize);
  const inner = decodeZstdRawFrame(frame);
  if (inner.byteLength !== uncompressedSize) {
    throw new Error('FMF v8 uncompressed size mismatch');
  }
  if (inner.byteLength < 6) {
    throw new Error('Invalid FMF v8 archive: inner record too short');
  }
  const handlerLen = inner[0] | (inner[1] << 8);
  if (2 + handlerLen + 4 > inner.byteLength) {
    throw new Error('Invalid FMF v8 archive: truncated handler header');
  }
  const handler = TEXT_DECODER.decode(inner.subarray(2, 2 + handlerLen));
  const payloadLen = readUint32LE(inner, 2 + handlerLen);
  const payloadStart = 2 + handlerLen + 4;
  if (payloadStart + payloadLen !== inner.byteLength) {
    throw new Error('Invalid FMF v8 archive: payload length mismatch');
  }
  const payloadText = TEXT_DECODER.decode(inner.subarray(payloadStart, payloadStart + payloadLen));
  return {
    version,
    handler,
    uncompressedSize,
    compressedSize,
    payloadText,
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
