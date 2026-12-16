import test from 'node:test';
import assert from 'node:assert/strict';
import { computeSaveFileFingerprint } from './saveFileFingerprint';

test('save file fingerprint is stable for identical bytes and changes with head, middle, or tail content on >4 MB files', async () => {
  const size = 4 * 1024 * 1024 + 123;
  const makeBuffer = () => new Uint8Array(size).fill(7);
  const first = new Blob([makeBuffer()]);
  const second = new Blob([makeBuffer()]);

  const headChanged = makeBuffer();
  headChanged[10] = 8;
  const midChanged = makeBuffer();
  midChanged[Math.floor(size / 2)] = 9;
  const tailChanged = makeBuffer();
  tailChanged[size - 1] = 10;

  const firstFingerprint = await computeSaveFileFingerprint(first);
  const secondFingerprint = await computeSaveFileFingerprint(second);
  const headFingerprint = await computeSaveFileFingerprint(new Blob([headChanged]));
  const midFingerprint = await computeSaveFileFingerprint(new Blob([midChanged]));
  const tailFingerprint = await computeSaveFileFingerprint(new Blob([tailChanged]));

  assert.ok(firstFingerprint);
  assert.match(firstFingerprint ?? '', /^r16:\d+:[a-f0-9]{64}$/);
  assert.equal(firstFingerprint, secondFingerprint);
  assert.notEqual(firstFingerprint, headFingerprint);
  assert.notEqual(firstFingerprint, midFingerprint);
  assert.notEqual(firstFingerprint, tailFingerprint);
});

test('save file fingerprint hashes <=4 MB files in full, includes size, and skips empty files', async () => {
  const smallA = new Blob([new Uint8Array([1, 2, 3])]);
  const smallB = new Blob([new Uint8Array([1, 9, 3])]);
  const smallC = new Blob([new Uint8Array([1, 2, 3, 4])]);

  const fpA = await computeSaveFileFingerprint(smallA);
  const fpB = await computeSaveFileFingerprint(smallB);
  const fpC = await computeSaveFileFingerprint(smallC);

  assert.ok(fpA?.startsWith('r16:3:'));
  assert.match(fpA ?? '', /^r16:3:[a-f0-9]{64}$/);
  assert.notEqual(fpA, fpB);
  assert.notEqual(fpA, fpC);
  assert.equal(await computeSaveFileFingerprint(new Blob([])), null);
});
