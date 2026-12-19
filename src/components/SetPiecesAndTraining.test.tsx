/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { useState } from 'react';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  waitFor,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { SetPiecesAndTraining } from './SetPiecesAndTraining';
import { SetPieceImportAuditDrawer } from './SetPieceImportAuditDrawer';
import {
  SET_PIECE_PACK_HANDLER,
  buildAomDetails,
  buildRev60RoutineData,
  encodeRev60RoutineStream,
  encodeZstdRawFrame,
  FMF_V8_HEADER,
  parseFmfV8Archive,
  auditImportedFmfRoutine,
  serializeSetPiecePackFmf,
  serializeSetPieceRoutineFmf,
} from '../utils/fmfSetPieceExporter';
import { buildDynamicSetPieceRoutines } from '../utils/fmSyncEngine';
import { subscribeFeedback } from '../utils/feedbackBus';
import type { PlayerRecord } from '../types/fm27';

function makePlayer(
  id: string,
  name: string,
  position: string,
  attrs: Partial<PlayerRecord['attributes']> = {},
  preferredFoot: 'Right' | 'Left' | 'Either' = 'Right',
): PlayerRecord {
  return {
    id,
    number: 1,
    name,
    age: 24,
    position,
    preferredFoot,
    ipRole: 'CM',
    oopRole: 'CM',
    ability: 3.5,
    potential: 4.0,
    wagePw: 1200,
    expires: '30/06/2029',
    status: 'Starter',
    apps: '8',
    minutes: 720,
    rating: 7.1,
    goals: 2,
    xG: 1.4,
    xGPer90: 0.17,
    assists: 2,
    xA: 1.1,
    xAPer90: 0.14,
    drbPer90: 1.0,
    prPassesPer90: 4.0,
    hdrPct: 66,
    intPer90: 1.5,
    tckPct: 80,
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
      longThrows: 12,
      marking: 13,
      positioning: 13,
      penalties: 12,
      composure: 14,
      bravery: 13,
      strength: 13,
      balance: 13,
      ...attrs,
    },
    notes: 'Squad player',
  };
}

const SAMPLE_SQUAD: PlayerRecord[] = [
  makePlayer('cb1', 'Josip Sutalo', 'D (C)', {
    jumpingReach: 17,
    heading: 16,
    marking: 16,
    bravery: 15,
  }),
  makePlayer('st1', 'Brian Brobbey', 'ST (C)', {
    jumpingReach: 15,
    heading: 15,
    finishing: 16,
    penalties: 14,
  }),
  makePlayer(
    'cm1',
    'Branco van den Boomen',
    'M (C)',
    { freeKicks: 17, corners: 16, longShots: 15, technique: 16, penalties: 17, composure: 16 },
    'Right',
  ),
  makePlayer(
    'am1',
    'Steven Berghuis',
    'AM (RC)',
    { freeKicks: 16, corners: 16, crossing: 16, technique: 17, penalties: 15, composure: 15 },
    'Left',
  ),
  makePlayer(
    'lb1',
    'Jorrel Hato',
    'D (LC)',
    { pace: 16, acceleration: 16, longThrows: 15, strength: 14 },
    'Left',
  ),
  makePlayer(
    'rb1',
    'Devyne Rensch',
    'D (R)',
    { pace: 15, acceleration: 15, tackling: 15, longThrows: 13 },
    'Right',
  ),
];

describe('R371: SetPiecesAndTraining 10-category hub and FMF v8 export', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('renders EmptyStatePanel when players array is empty', () => {
    render(
      <SetPiecesAndTraining
        players={[]}
        saveDate="--"
        upcomingFixtures={[]}
        clubName="Awaiting .fm Save"
      />,
    );
    assert.ok(screen.getByText(/Import your \.fm save|No Squad Data|Set-Piece/i));
  });

  test('switches across Corners, Free Kicks, Throw-ins, Penalties and Attacking/Defending phases with per-category decoded banner', () => {
    render(
      <SetPiecesAndTraining
        players={SAMPLE_SQUAD}
        setPieces={{
          routines: [
            { slot: 0, name: 'Corner Near Post 1' },
            { slot: 8, name: 'Wide FK Routine 1' },
            { slot: 9, name: 'Direct FK Routine 2' },
          ],
          totalSlots: 20,
        }}
        saveDate="17/12/2026"
        upcomingFixtures={[]}
        clubName="AFC Ajax"
      />,
    );

    // Zero nested role="tablist"; categories use role="group" with aria-pressed buttons
    assert.equal(screen.queryByRole('tablist'), null);
    assert.equal(
      screen.getByRole('button', { name: 'Corners' }).getAttribute('aria-pressed'),
      'true',
    );

    // Default: Corners (Attacking)
    assert.ok(screen.getByText(/Saved Set Pieces · Corners/));
    assert.ok(screen.getByText(/Corner Near Post 1/));
    assert.ok(screen.getByText(/3 routines · 20 active slots/));
    assert.equal(screen.queryByText(/decoded ·/i), null);
    assert.ok(screen.getByRole('button', { name: /Export Routine/i }));
    assert.equal(screen.queryByRole('button', { name: /Export \.fmf/i }), null);
    assert.ok(screen.getByText(/\.acspr/));

    // Switch to Defending Corners
    fireEvent.click(screen.getByRole('button', { name: 'Defending' }));
    assert.ok(screen.getByText(/\.dcspr/));

    // Switch to Free Kicks (Defending -> Attacking)
    fireEvent.click(screen.getByRole('button', { name: 'Free Kicks' }));
    assert.equal(
      screen.getByRole('button', { name: 'Free Kicks' }).getAttribute('aria-pressed'),
      'true',
    );
    assert.equal(
      screen.getByRole('button', { name: 'Corners' }).getAttribute('aria-pressed'),
      'false',
    );
    assert.ok(screen.getByText(/Saved Set Pieces · Free Kicks/));
    assert.ok(screen.getByText(/Wide FK Routine 1/));
    assert.ok(screen.getByText(/\.dfkspr/));

    fireEvent.click(screen.getByRole('button', { name: 'Attacking' }));
    assert.ok(screen.getByText(/\.afkspr/));
    assert.ok(screen.getByText(/Direct Free Kick Takers/));

    // Switch to Throw-ins
    fireEvent.click(screen.getByRole('button', { name: 'Throw-ins' }));
    assert.ok(screen.getByText(/Long Throw Specialists/));
    assert.ok(screen.getByText(/\.tispr/));

    // Switch to Penalties
    fireEvent.click(screen.getByRole('button', { name: 'Penalties' }));
    assert.ok(screen.getByText(/Penalty Taker Ladder/));
    assert.ok(screen.getAllByText(/Branco van den Boomen/).length >= 1);
  });

  test('R447: imports a valid FMF v8 routine and renders the slide-over Squad Audit drawer with Match/Gap badges', async () => {
    render(
      <SetPiecesAndTraining
        players={SAMPLE_SQUAD}
        saveDate="17/12/2026"
        upcomingFixtures={[]}
        clubName="AFC Ajax"
      />,
    );

    // Import Routine (.fmf) button is rendered alongside Export All Pack (.fmf)
    assert.ok(screen.getByRole('button', { name: /Import Routine \(\.fmf\)/i }));
    assert.ok(screen.getByRole('button', { name: /Export All Pack \(\.fmf\)/i }));

    const fileInput = screen.getByLabelText(
      /Import FM27 set-piece routine file/i,
    ) as HTMLInputElement;
    assert.equal(fileInput.getAttribute('accept'), '.acspr,.dcspr,.afkspr,.dfkspr,.tispr,.fmf');

    const cornerRoutine = buildDynamicSetPieceRoutines(SAMPLE_SQUAD).routines.find(
      (r) => r.category === 'attacking_corners',
    );
    assert.ok(cornerRoutine);
    const exported = serializeSetPieceRoutineFmf(cornerRoutine, 'AFC Ajax');

    const mockFile = {
      name: 'near-post-overload.acspr',
      size: exported.bytes.byteLength,
      arrayBuffer: async () => exported.bytes.slice().buffer,
    } as unknown as File;

    fireEvent.change(fileInput, { target: { files: [mockFile] } });

    const dialog = await waitFor(() =>
      screen.getByRole('dialog', { name: /Imported Routine Audit/i }),
    );

    assert.ok(dialog.textContent?.includes('near-post-overload.acspr'));
    assert.ok(dialog.textContent?.includes('FM27 Routine'));
    assert.ok(dialog.textContent?.includes('Attacking Corners'));
    assert.ok(dialog.textContent?.includes('Slots Matched'));
    assert.ok(screen.getAllByText('Match').length >= 1);
    // R498: plain-language copy omits internal revision numbers and handler constants
    assert.equal(dialog.textContent?.includes('FMF v8 · Rev 60'), false);
    assert.equal(dialog.textContent?.includes('ATTACK_CORNER_ROUTINE_TYPE_HANDLER'), false);
    // R498: fitReason is rendered visibly inline without pointer hover
    assert.match(
      dialog.textContent ?? '',
      /Strong aerial fit|Aerial gap|Strong delivery|already assigned/i,
    );

    // Close drawer via Close Audit button
    fireEvent.click(screen.getByRole('button', { name: 'Close Audit' }));
    await waitFor(() => {
      assert.equal(screen.queryByRole('dialog', { name: /Imported Routine Audit/i }), null);
    });
  });

  test('R447: shows a clear inline error state in the audit drawer when an invalid/corrupted FMF file is imported', async () => {
    render(
      <SetPiecesAndTraining
        players={SAMPLE_SQUAD}
        saveDate="17/12/2026"
        upcomingFixtures={[]}
        clubName="AFC Ajax"
      />,
    );

    const fileInput = screen.getByLabelText(
      /Import FM27 set-piece routine file/i,
    ) as HTMLInputElement;
    const corrupted = new Uint8Array(64).fill(0xde);
    const badFile = {
      name: 'broken-routine.acspr',
      size: corrupted.byteLength,
      arrayBuffer: async () => corrupted.buffer,
    } as unknown as File;

    fireEvent.change(fileInput, { target: { files: [badFile] } });

    const alert = await waitFor(() => screen.getByRole('alert'));

    assert.ok(screen.getByText('broken-routine.acspr'));
    assert.ok(screen.getByText(/Could not import set-piece file/i));
    assert.ok(screen.getByText(/not a recognised FM27 set-piece routine/i));
    assert.equal(alert.textContent?.includes('Unable to decode FMF v8 routine'), false);
    assert.equal(alert.textContent?.includes('magic mismatch'), false);
    assert.doesNotMatch(alert.textContent ?? '', /Zstandard|_data\/details\.aom/i);
    assert.ok(screen.getByRole('button', { name: /Choose Another File/i }));

    // Main Set Pieces view remains intact behind the drawer
    assert.ok(screen.getByRole('button', { name: 'Corners' }));
  });

  test('R498: imports a 10-routine FMF pack, switches routines in the drawer, shows inline fit reasons, and emits pack summary toast', async () => {
    const toastMessages: string[] = [];
    const unsubscribe = subscribeFeedback((msg) => {
      toastMessages.push(msg.text);
    });

    try {
      render(
        <SetPiecesAndTraining
          players={SAMPLE_SQUAD}
          saveDate="17/12/2026"
          upcomingFixtures={[]}
          clubName="AFC Ajax"
        />,
      );

      const summary = buildDynamicSetPieceRoutines(SAMPLE_SQUAD);
      const pack = serializeSetPiecePackFmf(summary.routines, 'AFC Ajax');
      const fileInput = screen.getByLabelText(
        /Import FM27 set-piece routine file/i,
      ) as HTMLInputElement;

      const packFile = {
        name: pack.filename,
        size: pack.bytes.byteLength,
        arrayBuffer: async () => pack.bytes.slice().buffer,
      } as unknown as File;

      fireEvent.change(fileInput, { target: { files: [packFile] } });

      const dialog = await waitFor(() =>
        screen.getByRole('dialog', { name: /Imported Routine Audit/i }),
      );

      const expectedCount = summary.routines.length;
      assert.ok(dialog.textContent?.includes('FM27 Routine Pack'));
      assert.ok(dialog.textContent?.includes(`${expectedCount} Routines`));
      assert.equal(dialog.textContent?.includes(SET_PIECE_PACK_HANDLER), false);

      // Routine switcher lists all pack routines
      const switcher = screen.getByRole('group', { name: /Imported pack routines/i });
      const routineButtons = Array.from(switcher.querySelectorAll('button')) as HTMLButtonElement[];
      assert.equal(routineButtons.length, expectedCount);
      assert.equal(routineButtons[0].getAttribute('aria-pressed'), 'true');

      // Switch to a different routine in the pack
      const targetBtn = routineButtons.find((btn) =>
        btn.textContent?.includes('Attacking Throw-ins'),
      );
      assert.ok(targetBtn, 'Expected Attacking Throw-ins routine button in pack switcher');
      fireEvent.click(targetBtn);
      assert.equal(targetBtn.getAttribute('aria-pressed'), 'true');
      assert.ok(dialog.textContent?.includes('Attacking Throw-ins'));

      // Toast summarizes total routines audited for pack imports
      assert.equal(toastMessages.length, 1);
      assert.match(
        toastMessages[0],
        new RegExp(`Audited ${expectedCount} routines from afc-ajax-set-pieces-pack\\.fmf`, 'i'),
      );
    } finally {
      unsubscribe();
    }
  });

  test('R498: renders partial pack decode warnings, empty-slot plain copy, and empty-title fallback in SetPieceImportAuditDrawer', () => {
    const summary = buildDynamicSetPieceRoutines(SAMPLE_SQUAD);
    const cornerRoutine = summary.routines.find((r) => r.category === 'attacking_corners');
    assert.ok(cornerRoutine);

    // Build a 2-entry pack with 1 valid routine and 1 corrupted entry
    const validBytes = encodeRev60RoutineStream(
      buildRev60RoutineData(cornerRoutine, 'attacking_corners'),
    );
    const brokenBytes = new Uint8Array(16).fill(0x55);
    const detailsBytes = buildAomDetails(SET_PIECE_PACK_HANDLER, '', 'Partial pack test');
    const c0 = encodeZstdRawFrame(validBytes);
    const c1 = encodeZstdRawFrame(brokenBytes);
    const cDetails = encodeZstdRawFrame(detailsBytes);

    const writeU32 = (v: number) => {
      const b = new Uint8Array(4);
      b[0] = v & 0xff;
      b[1] = (v >>> 8) & 0xff;
      b[2] = (v >>> 16) & 0xff;
      b[3] = (v >>> 24) & 0xff;
      return b;
    };
    const writeU64 = (v: number) => {
      const b = new Uint8Array(8);
      b.set(writeU32(v >>> 0), 0);
      b.set(writeU32(Math.floor(v / 0x1_0000_0000) >>> 0), 4);
      return b;
    };
    const lpStr = (s: string) => {
      const raw = new TextEncoder().encode(s);
      const out = new Uint8Array(4 + raw.byteLength);
      out.set(writeU32(raw.byteLength), 0);
      out.set(raw, 4);
      return out;
    };
    const concat = (parts: Uint8Array[]) => {
      const total = parts.reduce((acc, p) => acc + p.byteLength, 0);
      const out = new Uint8Array(total);
      let pos = 0;
      for (const p of parts) {
        out.set(p, pos);
        pos += p.byteLength;
      }
      return out;
    };
    const entryMeta = (name: string, ext: string, off: number, stored: number, raw: number) =>
      concat([
        lpStr(name),
        lpStr(ext),
        writeU64(off),
        writeU64(stored),
        writeU64(raw),
        writeU64(1_700_000_000),
        writeU64(1_700_000_000),
      ]);

    const body = concat([c0, c1, cDetails]);
    const toc = concat([
      lpStr('Partial Pack'),
      writeU32(2),
      entryMeta('01-attacking-corners', '.acspr', 0, c0.byteLength, validBytes.byteLength),
      entryMeta('02-corrupt-entry', '.dcspr', c0.byteLength, c1.byteLength, brokenBytes.byteLength),
      writeU32(1),
      lpStr('_data'),
      writeU32(1),
      entryMeta(
        'details',
        '.aom',
        c0.byteLength + c1.byteLength,
        cDetails.byteLength,
        detailsBytes.byteLength,
      ),
      writeU32(0),
    ]);
    const tocFrame = encodeZstdRawFrame(toc);
    const dirPointer = concat([writeU64(17 + body.byteLength), writeU64(17), new Uint8Array([3])]);
    const partialPackBytes = concat([FMF_V8_HEADER, dirPointer, body, FMF_V8_HEADER, tocFrame]);

    const parsed = parseFmfV8Archive(partialPackBytes);
    const audited = auditImportedFmfRoutine(parsed, SAMPLE_SQUAD, 'partial-pack.fmf');

    // Also clear title and rows on the first routine to verify empty-title fallback and empty-slot copy
    const modifiedAudit = {
      ...audited,
      archive: { ...audited.archive, title: '' },
      routines: [
        {
          ...audited.routines[0],
          title: '',
          rows: [],
          matchedCount: 0,
          gapCount: 0,
          totalSlots: 0,
        },
      ],
    };

    render(
      <SetPieceImportAuditDrawer
        open
        audit={modifiedAudit}
        error={null}
        clubName="AFC Ajax"
        onClose={() => {}}
        onImportAnother={() => {}}
      />,
    );

    const dialog = screen.getByRole('dialog', { name: /Imported Routine Audit/i });
    assert.ok(dialog.textContent?.includes('1 routine in this pack could not be read'));
    assert.ok(dialog.textContent?.includes('02-corrupt-entry.dcspr'));
    assert.ok(
      dialog.textContent?.includes('No active role slots were found in this routine file.'),
    );
    assert.equal(
      dialog.textContent?.includes('No active role slots were encoded in this routine stream.'),
      false,
    );
    // Empty title falls back cleanly to categoryLabel
    assert.ok(dialog.textContent?.includes('Attacking Corners'));
  });

  test('R457: export toasts include Football Manager set pieces folder guidance and mobile category picker omits raw extensions', async () => {
    const messages: string[] = [];
    const unsubscribe = subscribeFeedback((msg) => {
      messages.push(msg.text);
    });

    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = () => 'blob:mock-fmf';
    URL.revokeObjectURL = () => {};

    try {
      render(
        <SetPiecesAndTraining
          players={SAMPLE_SQUAD}
          saveDate="17/12/2026"
          upcomingFixtures={[]}
          clubName="AFC Ajax"
        />,
      );

      // Single-routine export button uses "Export Routine" + extension badge, not "Export .fmf"
      const singleExportBtn = screen.getByRole('button', { name: /Export Routine/i });
      assert.ok(singleExportBtn.textContent?.includes('.acspr'));
      assert.equal(screen.queryByRole('button', { name: /Export \.fmf/i }), null);

      fireEvent.click(singleExportBtn);
      await waitFor(() => {
        assert.equal(messages.length, 1);
      });
      fireEvent.click(screen.getByRole('button', { name: /Export All Pack \(\.fmf\)/i }));
      await waitFor(() => {
        assert.equal(messages.length, 2);
      });

      assert.match(messages[0], /set pieces folder/i);
      assert.match(messages[0], /\.acspr/);
      assert.match(messages[1], /set pieces folder/i);
      assert.match(messages[1], /\.fmf/);

      // Open mobile lens picker and verify category details omit raw extensions
      const lensTrigger = screen.getByRole('button', { name: /Category:/i });
      fireEvent.click(lensTrigger);
      const pickerDialog = screen.getByRole('dialog', { name: /Set Piece Category/i });
      assert.doesNotMatch(
        pickerDialog.textContent ?? '',
        /\.acspr|\.dcspr|\.afkspr|\.dfkspr|\.tispr/i,
      );
    } finally {
      unsubscribe();
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
    }
  });

  test('R525: SetPieceImportAuditDrawer manages initial focus, Tab/Shift+Tab wrapping, Escape dismissal, and focus restoration', () => {
    const cornerRoutine = buildDynamicSetPieceRoutines(SAMPLE_SQUAD).routines.find(
      (r) => r.category === 'attacking_corners',
    );
    assert.ok(cornerRoutine);
    const exported = serializeSetPieceRoutineFmf(cornerRoutine, 'AFC Ajax');
    const parsed = parseFmfV8Archive(exported.bytes);
    const audited = auditImportedFmfRoutine(parsed, SAMPLE_SQUAD, 'near-post-overload.acspr');

    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <div>
          <button type="button" onClick={() => setOpen(true)}>
            Open Routine Audit
          </button>
          <SetPieceImportAuditDrawer
            open={open}
            audit={audited}
            error={null}
            clubName="AFC Ajax"
            onClose={() => setOpen(false)}
            onImportAnother={() => {}}
          />
        </div>
      );
    }

    render(<Harness />);

    const opener = screen.getByRole('button', { name: 'Open Routine Audit' });
    opener.focus();
    assert.equal(harness.document.activeElement === opener, true);

    fireEvent.click(opener);
    harness.animationFrame.flush();

    const dialog = screen.getByRole('dialog', { name: /Imported Routine Audit/i });
    assert.equal(dialog.getAttribute('aria-modal'), 'true');
    assert.equal(dialog.getAttribute('tabindex'), '-1');

    const closeHeaderBtn = screen.getByRole('button', { name: 'Close audit drawer' });
    const closeFooterBtn = screen.getByRole('button', { name: 'Close Audit' });

    // Initial focus lands inside the drawer on the first focusable control
    assert.equal(harness.document.activeElement === closeHeaderBtn, true);

    // Shift+Tab from first control wraps to the last focusable control
    fireEvent.keyDown(closeHeaderBtn, { key: 'Tab', shiftKey: true });
    assert.equal(harness.document.activeElement === closeFooterBtn, true);

    // Tab from last control wraps back to the first focusable control
    fireEvent.keyDown(closeFooterBtn, { key: 'Tab', shiftKey: false });
    assert.equal(harness.document.activeElement === closeHeaderBtn, true);

    // Pressing Escape closes the drawer and restores focus to the opener button
    fireEvent.keyDown(harness.window, { key: 'Escape' });
    assert.equal(screen.queryByRole('dialog', { name: /Imported Routine Audit/i }) === null, true);
    assert.equal(harness.document.activeElement === opener, true);
  });

  test('R538: applies tabular-nums to Role Group and Assigned Specialist table cells', () => {
    render(
      <SetPiecesAndTraining
        players={SAMPLE_SQUAD}
        saveDate="17/12/2026"
        upcomingFixtures={[]}
        clubName="AFC Ajax"
      />,
    );

    const table = screen.getByRole('table', { name: /Set-piece assignments/i });
    const firstRowCells = table.querySelectorAll('tbody tr:first-child td');
    assert.equal(firstRowCells.length, 4);
    assert.match(firstRowCells[1].className, /\btabular-nums\b/);
    assert.match(firstRowCells[2].className, /\btabular-nums\b/);
  });
});
