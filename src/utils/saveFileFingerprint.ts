/**
 * Content fingerprint for an uploaded .fm file.
 *
 * Files up to 4 MB are hashed in full with SHA-256. Larger saves hash a size
 * header plus three 1 MB slices (head, middle, tail) so 100–250 MB saves
 * fingerprint in a few milliseconds while keeping peak memory under 4 MB.
 */

const FULL_HASH_MAX_BYTES = 4 * 1024 * 1024;
const SAMPLE_SLICE_BYTES = 1024 * 1024;

function toHex(bytes: Uint8Array): string {
  let out = '';
  for (const byte of bytes) {
    out += byte.toString(16).padStart(2, '0');
  }
  return out;
}

function encodeSizeHeader(size: number): Uint8Array {
  const text = `r16:${size}:`;
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) {
    bytes[i] = text.charCodeAt(i);
  }
  return bytes;
}

export async function computeSaveFileFingerprint(file: Blob): Promise<string | null> {
  if (!(file.size > 0) || !globalThis.crypto?.subtle) return null;

  let digestBuffer: ArrayBuffer;
  if (file.size <= FULL_HASH_MAX_BYTES) {
    const fullBytes = new Uint8Array(await file.arrayBuffer());
    digestBuffer = await crypto.subtle.digest('SHA-256', fullBytes);
  } else {
    const sizeHeader = encodeSizeHeader(file.size);
    const midStart = Math.floor((file.size - SAMPLE_SLICE_BYTES) / 2);
    const tailStart = file.size - SAMPLE_SLICE_BYTES;
    const slices = [
      file.slice(0, SAMPLE_SLICE_BYTES),
      file.slice(midStart, midStart + SAMPLE_SLICE_BYTES),
      file.slice(tailStart, file.size),
    ];

    const combined = new Uint8Array(sizeHeader.byteLength + SAMPLE_SLICE_BYTES * slices.length);
    combined.set(sizeHeader, 0);
    let offset = sizeHeader.byteLength;
    for (const slice of slices) {
      const sliceBytes = new Uint8Array(await slice.arrayBuffer());
      combined.set(sliceBytes, offset);
      offset += sliceBytes.byteLength;
    }
    digestBuffer = await crypto.subtle.digest(
      'SHA-256',
      offset === combined.byteLength ? combined : combined.subarray(0, offset),
    );
  }

  return `r16:${file.size}:${toHex(new Uint8Array(digestBuffer))}`;
}
