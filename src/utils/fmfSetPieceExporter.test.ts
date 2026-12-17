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
  assert.ok(
    parsedPack.payloadText.startsWith('<?xml version="1.0" encoding="utf-8"?>\n'),
    'Pack archive must emit XML declaration at document root',
  );
  assert.equal(
    (parsedPack.payloadText.match(/<\?xml\b/g) || []).length,
    1,
    'Pack archive must not embed XML declarations inside <list id="routines">',
  );

  // Invalid FMF archive rejections
  assert.throws(() => parseFmfV8Archive(new Uint8Array(10)), /too short/);
  const badFmf = new Uint8Array(pack.bytes);
  badFmf[0] = 0xff;
  assert.throws(() => parseFmfV8Archive(badFmf), /magic mismatch/);

  // Safe no-op in headless Node (no document)
  assert.doesNotThrow(() => triggerFmfDownload(pack.filename, pack.bytes));
});

test('R371: triggerFmfDownload defers URL.revokeObjectURL by 4000ms after link.click()', (t) => {
  const originalDocument = globalThis.document;
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;
  const originalSetTimeout = globalThis.setTimeout;

  const events: string[] = [];
  const scheduled: Array<{ fn: () => void; delay: number }> = [];
  const fakeLink = {
    href: '',
    download: '',
    style: { display: '' },
    click() {
      events.push(`click:${this.download}:${this.href}`);
    },
  };

  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    writable: true,
    value: {
      createElement(tag: string) {
        assert.equal(tag, 'a');
        return fakeLink;
      },
      body: {
        appendChild(node: unknown) {
          assert.equal(node, fakeLink);
          events.push('append');
        },
        removeChild(node: unknown) {
          assert.equal(node, fakeLink);
          events.push('remove');
        },
      },
    },
  });
  URL.createObjectURL = () => 'blob:fm27-test-url';
  URL.revokeObjectURL = (url: string) => {
    events.push(`revoke:${url}`);
  };
  globalThis.setTimeout = ((fn: () => void, delay?: number) => {
    scheduled.push({ fn, delay: Number(delay) });
    return 1 as unknown as ReturnType<typeof setTimeout>;
  }) as typeof setTimeout;

  t.after(() => {
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      writable: true,
      value: originalDocument,
    });
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
    globalThis.setTimeout = originalSetTimeout;
  });

  triggerFmfDownload('ajax-corners.acspr', new Uint8Array([1, 2, 3]));

  assert.deepEqual(events, ['append', 'click:ajax-corners.acspr:blob:fm27-test-url', 'remove']);
  assert.equal(scheduled.length, 1);
  assert.equal(scheduled[0].delay, 4000);

  scheduled[0].fn();
  assert.deepEqual(events, [
    'append',
    'click:ajax-corners.acspr:blob:fm27-test-url',
    'remove',
    'revoke:blob:fm27-test-url',
  ]);
});
