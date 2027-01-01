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
import { injectLazyModuleFault, resetLazyModuleFaults } from '../utils/lazyModuleCache';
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
    render(<SetPiecesAndTraining players={[]} clubName="Awaiting .fm Save" />);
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
    render(<SetPiecesAndTraining players={SAMPLE_SQUAD} clubName="AFC Ajax" />);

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
    render(<SetPiecesAndTraining players={SAMPLE_SQUAD} clubName="AFC Ajax" />);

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
      render(<SetPiecesAndTraining players={SAMPLE_SQUAD} clubName="AFC Ajax" />);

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
      await waitFor(() => {
        const updatedButtons = Array.from(
          screen.getByRole('group', { name: /Imported pack routines/i }).querySelectorAll('button'),
        ) as HTMLButtonElement[];
        const activeBtn = updatedButtons.find((btn) =>
          btn.textContent?.includes('Attacking Throw-ins'),
        );
        assert.ok(activeBtn);
        assert.equal(activeBtn.getAttribute('aria-pressed'), 'true');
        assert.ok(dialog.textContent?.includes('Attacking Throw-ins'));
      });

      // Toast summarizes total routines audited for pack imports
      assert.equal(toastMessages.length, 1);
      assert.match(
        toastMessages[0],
        new RegExp(`Audited ${expectedCount} routines from afc-ajax-set-pieces-pack\\.fmf`, 'i'),
      );

      // Re-importing a pack resets the selected routine back to index 0
      fireEvent.change(fileInput, { target: { files: [packFile] } });
      await waitFor(() => {
        const refreshedSwitcher = screen.getByRole('group', { name: /Imported pack routines/i });
        const refreshedButtons = Array.from(
          refreshedSwitcher.querySelectorAll('button'),
        ) as HTMLButtonElement[];
        assert.equal(refreshedButtons[0].getAttribute('aria-pressed'), 'true');
        assert.equal(toastMessages.length, 2);
      });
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
      render(<SetPiecesAndTraining players={SAMPLE_SQUAD} clubName="AFC Ajax" />);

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
    render(<SetPiecesAndTraining players={SAMPLE_SQUAD} clubName="AFC Ajax" />);

    const table = screen.getByRole('table', { name: /Set-piece assignments/i });
    const firstRowHeader = table.querySelector('tbody tr:first-child th[scope="row"]');
    assert.ok(firstRowHeader);
    const firstRowCells = table.querySelectorAll('tbody tr:first-child td');
    assert.equal(firstRowCells.length, 4);
    assert.match(firstRowCells[0].className, /\btabular-nums\b/);
    assert.match(firstRowCells[1].className, /\btabular-nums\b/);
  });

  test('R718: supports cloning up to 3 variants, renaming, deleting down to 1, resetting defaults, and editing frequency/swing/strategy/priority/tasks', () => {
    let latestCustomRoutines: Record<string, unknown> | undefined;
    function ControlledSetPieces() {
      const [custom, setCustom] = useState<
        import('../types/fm27').CustomSetPieceRoutinesByCategory | undefined
      >(undefined);
      return (
        <SetPiecesAndTraining
          players={SAMPLE_SQUAD}
          clubName="AFC Ajax"
          customSetPieceRoutines={custom}
          onChangeCustomSetPieceRoutines={(next) => {
            latestCustomRoutines = next;
            setCustom(next);
          }}
        />
      );
    }

    render(<ControlledSetPieces />);

    // Default attacking corners starts with 2 routines (2/3); clone once -> 3/3 and clone disables
    const cloneBtn = screen.getByRole('button', { name: /\+ Clone/i }) as HTMLButtonElement;
    assert.equal(cloneBtn.disabled, false);
    assert.match(cloneBtn.textContent ?? '', /2\/3/);
    fireEvent.click(cloneBtn);
    assert.match(cloneBtn.textContent ?? '', /3\/3/);
    assert.equal(cloneBtn.disabled, true);

    // Rename active variant
    const nameInput = screen.getByLabelText(/Variant Name/i) as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: 'Near Post Overload' } });
    assert.equal(nameInput.value, 'Near Post Overload');

    // Change Frequency Weight to More Often (8), Delivery Swing to Outswinger, Strategy to Far Post
    const moreOftenBtn = screen.getByRole('button', { name: /More Often/i });
    fireEvent.click(moreOftenBtn);
    assert.equal(moreOftenBtn.getAttribute('aria-pressed'), 'true');

    const outswingerBtn = screen.getByRole('button', { name: /Outswinger/i });
    fireEvent.click(outswingerBtn);
    assert.equal(outswingerBtn.getAttribute('aria-pressed'), 'true');

    const farPostBtn = screen.getByRole('button', { name: /^Far Post$/i });
    fireEvent.click(farPostBtn);
    assert.equal(farPostBtn.getAttribute('aria-pressed'), 'true');

    // Reorder role-group priority: move first group down
    const moveDownFirst = screen.getByRole('button', { name: /Move Aerial Threats down/i });
    fireEvent.click(moveDownFirst);

    // Change Main Task and Backup Task on first slot
    const mainSelects = screen.getAllByLabelText(/^Main task for /i) as HTMLSelectElement[];
    const backupSelects = screen.getAllByLabelText(/^Backup task for /i) as HTMLSelectElement[];
    fireEvent.change(mainSelects[0], { target: { value: '6' } });
    fireEvent.change(backupSelects[0], { target: { value: '8' } });
    assert.equal(mainSelects[0].value, '6');
    assert.equal(backupSelects[0].value, '8');

    // Delete variant down to 2, then down to 1, then Delete disables at 1 (two-step inline confirmation)
    const deleteBtn = screen.getByRole('button', { name: /Delete variant/i }) as HTMLButtonElement;
    assert.equal(deleteBtn.disabled, false);
    fireEvent.click(deleteBtn);
    assert.match(cloneBtn.textContent ?? '', /3\/3/);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Delete' }));
    assert.match(cloneBtn.textContent ?? '', /2\/3/);
    fireEvent.click(deleteBtn);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Delete' }));
    assert.match(cloneBtn.textContent ?? '', /1\/3/);
    assert.equal(deleteBtn.disabled, true);

    // Reset Defaults restores auto-generated baseline and clears custom entry for this category
    const resetBtn = screen.getByRole('button', { name: /Reset Defaults/i });
    fireEvent.click(resetBtn);
    assert.notEqual(latestCustomRoutines, undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Reset' }));
    assert.equal(latestCustomRoutines, undefined);

    // Zero raw CA, raw PA, or hidden attributes in DOM
    const rootText = document.body.textContent ?? '';
    assert.doesNotMatch(rootText, /\brawCA\b|\brawPA\b|Current Ability|Potential Ability/i);
  });

  test('R718: Throw-ins category exposes 3-third style controls that persist across tab switches', () => {
    render(<SetPiecesAndTraining players={SAMPLE_SQUAD} clubName="AFC Ajax" />);

    // Switch to Throw-ins
    fireEvent.click(screen.getByRole('button', { name: /^Throw-ins$/i }));
    const defGroup = screen.getByRole('group', { name: /Defensive Third throw-in style/i });
    const midGroup = screen.getByRole('group', { name: /Middle Third throw-in style/i });
    const atkGroup = screen.getByRole('group', { name: /Attacking Third throw-in style/i });

    const findBtn = (group: HTMLElement, pattern: RegExp) =>
      (Array.from(group.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
        pattern.test(b.textContent ?? ''),
      )!;

    const defMixed = findBtn(defGroup, /Mixed/i);
    const midLong = findBtn(midGroup, /Long/i);
    const atkShort = findBtn(atkGroup, /Short/i);

    fireEvent.click(defMixed);
    fireEvent.click(midLong);
    fireEvent.click(atkShort);

    // Switch away to Corners and back to Throw-ins -> styles persist
    fireEvent.click(screen.getByRole('button', { name: /^Corners$/i }));
    fireEvent.click(screen.getByRole('button', { name: /^Throw-ins$/i }));

    const defGroupAfter = screen.getByRole('group', { name: /Defensive Third throw-in style/i });
    const midGroupAfter = screen.getByRole('group', { name: /Middle Third throw-in style/i });
    const atkGroupAfter = screen.getByRole('group', { name: /Attacking Third throw-in style/i });

    assert.equal(findBtn(defGroupAfter, /Mixed/i).getAttribute('aria-pressed'), 'true');
    assert.equal(findBtn(midGroupAfter, /Long/i).getAttribute('aria-pressed'), 'true');
    assert.equal(findBtn(atkGroupAfter, /Short/i).getAttribute('aria-pressed'), 'true');
  });

  test('R718: Load into Editor in SetPieceImportAuditDrawer imports decoded FMF routine into a variant slot', async () => {
    const { serializeSetPieceRoutineFmf } = await import('../utils/fmfSetPieceExporter');
    const { buildDynamicSetPieceRoutines } = await import('../utils/fmSyncEngine');
    const summary = buildDynamicSetPieceRoutines(SAMPLE_SQUAD);
    const corner = summary.routines.find((r) => r.category === 'attacking_corners')!;
    const exported = serializeSetPieceRoutineFmf(
      {
        ...corner,
        name: 'Imported Ajax Corner',
        frequencyWeight: 8,
        swing: 1,
        strategy: 2,
      },
      'AFC Ajax',
    );

    render(<SetPiecesAndTraining players={SAMPLE_SQUAD} clubName="AFC Ajax" />);

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const fmfFile = new File([exported.bytes.buffer as ArrayBuffer], exported.filename, {
      type: 'application/octet-stream',
    });
    fireEvent.change(fileInput, { target: { files: [fmfFile] } });

    const loadBtn = await screen.findByRole('button', { name: /Load into Editor/i });
    fireEvent.click(loadBtn);

    // Drawer closes and variant count increases from 2/3 -> 3/3 with imported settings loaded
    assert.equal(screen.queryByRole('dialog', { name: /Imported Routine Audit/i }), null);
    const cloneBtn = screen.getByRole('button', { name: /\+ Clone/i });
    assert.match(cloneBtn.textContent ?? '', /3\/3/);
    const moreOftenBtn = screen.getByRole('button', { name: /More Often/i });
    assert.equal(moreOftenBtn.getAttribute('aria-pressed'), 'true');
  });

  test('R740: emits set-piece editor, throw-in style, FMF export/import, and classified failure telemetry with zero PII and blur-gated rename', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../utils/telemetry');
    const { resetUsageSignalStateForTests } = await import('../utils/usageSignals');
    const { serializeSetPieceRoutineFmf } = await import('../utils/fmfSetPieceExporter');
    const { buildDynamicSetPieceRoutines } = await import('../utils/fmSyncEngine');

    const capturedEvents: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    const capturedExceptions: Array<{ err: unknown; ctx?: unknown }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = () => 'blob:mock-fmf-url';
    URL.revokeObjectURL = () => {};

    try {
      await initTelemetry(
        {
          posthogKey: 'phc_r740_set_pieces_test',
          sentryDsn: 'https://public@o123.ingest.sentry.io/456',
        },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              capturedEvents.push({ event, properties });
            },
          }),
          loadSentry: async () => ({
            init: () => {},
            captureException: (err, ctx) => {
              capturedExceptions.push({ err, ctx });
            },
          }),
        },
      );

      function ControlledSetPieces() {
        const [custom, setCustom] = useState<
          import('../types/fm27').CustomSetPieceRoutinesByCategory | undefined
        >(undefined);
        return (
          <SetPiecesAndTraining
            players={SAMPLE_SQUAD}
            clubName="AFC Ajax"
            customSetPieceRoutines={custom}
            onChangeCustomSetPieceRoutines={setCustom}
          />
        );
      }

      render(<ControlledSetPieces />);

      // 1. Export single routine & export full pack
      fireEvent.click(screen.getByRole('button', { name: /Export Routine/i }));
      await waitFor(() => {
        assert.ok(
          capturedEvents.some(
            (e) =>
              e.event === 'set_piece_fmf_exported' &&
              e.properties?.scope === 'routine' &&
              e.properties?.category === 'attacking_corners' &&
              e.properties?.routine_count === 1,
          ),
        );
      });
      fireEvent.click(screen.getByRole('button', { name: /Export All Pack/i }));
      await waitFor(() => {
        assert.ok(
          capturedEvents.some(
            (e) =>
              e.event === 'set_piece_fmf_exported' &&
              e.properties?.scope === 'pack' &&
              typeof e.properties?.routine_count === 'number' &&
              (e.properties?.routine_count as number) >= 10,
          ),
        );
      });

      // 2. Export failure reports workflow failure (both PostHog + Sentry)
      URL.createObjectURL = () => {
        throw new Error('Blob download failed');
      };
      fireEvent.click(screen.getByRole('button', { name: /Export Routine/i }));
      await waitFor(() => {
        assert.ok(
          capturedEvents.some(
            (e) =>
              e.event === 'set_piece_fmf_export_failed' &&
              e.properties?.scope === 'routine' &&
              e.properties?.stage === 'serialize_routine',
          ),
        );
      });
      assert.ok(capturedExceptions.length >= 1);
      URL.createObjectURL = () => 'blob:mock-fmf-url';

      // 3. Oversized file (> 4 MiB) emits captureEvent ONLY, NO Sentry exception
      const exceptionsBeforeOversize = capturedExceptions.length;
      const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
      const oversizedFile = new File([new Uint8Array(10)], 'huge-pack.fmf', {
        type: 'application/octet-stream',
      });
      Object.defineProperty(oversizedFile, 'size', { value: 5 * 1024 * 1024 });
      fireEvent.change(fileInput, { target: { files: [oversizedFile] } });
      await waitFor(() => {
        assert.ok(
          capturedEvents.some(
            (e) =>
              e.event === 'set_piece_fmf_import_failed' &&
              e.properties?.reason === 'file_too_large',
          ),
        );
      });
      assert.equal(
        capturedExceptions.length,
        exceptionsBeforeOversize,
        'Oversized FMF import must not report a Sentry exception',
      );

      // 4. Corrupt FMF file emits classified reason + Sentry reportWorkflowFailure
      const exceptionsBeforeCorrupt = capturedExceptions.length;
      const corruptFile = new File([new Uint8Array(64).fill(0x55)], 'bad-magic.acspr', {
        type: 'application/octet-stream',
      });
      fireEvent.change(fileInput, { target: { files: [corruptFile] } });
      await waitFor(() => {
        assert.ok(
          capturedEvents.some(
            (e) =>
              e.event === 'set_piece_fmf_import_failed' &&
              e.properties?.reason === 'magic_mismatch',
          ),
        );
      });
      assert.equal(capturedExceptions.length, exceptionsBeforeCorrupt + 1);

      // Close error drawer
      fireEvent.keyDown(window, { key: 'Escape' });

      // 5. Valid FMF import + Load into Editor emits imported & audit_loaded
      const summary = buildDynamicSetPieceRoutines(SAMPLE_SQUAD);
      const corner = summary.routines.find((r) => r.category === 'attacking_corners')!;
      const exported = serializeSetPieceRoutineFmf(corner, 'AFC Ajax');
      const validFile = new File([exported.bytes.buffer as ArrayBuffer], exported.filename, {
        type: 'application/octet-stream',
      });
      fireEvent.change(fileInput, { target: { files: [validFile] } });
      const loadBtn = await screen.findByRole('button', { name: /Load into Editor/i });
      fireEvent.click(loadBtn);

      assert.ok(
        capturedEvents.some(
          (e) =>
            e.event === 'set_piece_fmf_imported' &&
            e.properties?.scope === 'routine' &&
            e.properties?.routine_count === 1,
        ),
      );
      assert.ok(
        capturedEvents.some(
          (e) =>
            e.event === 'set_piece_audit_loaded' &&
            e.properties?.category === 'attacking_corners' &&
            e.properties?.mode === 'added' &&
            e.properties?.from_pack === false,
        ),
      );

      // 6. Variant rename does NOT emit on keystroke; emits once on blur
      const nameInput = screen.getByLabelText(/Variant Name/i) as HTMLInputElement;
      const nameEventsBefore = capturedEvents.filter(
        (e) => e.event === 'set_piece_routine_edited' && e.properties?.field_group === 'name',
      ).length;
      fireEvent.change(nameInput, { target: { value: 'N' } });
      fireEvent.change(nameInput, { target: { value: 'Ne' } });
      fireEvent.change(nameInput, { target: { value: 'Near Post Secret' } });
      assert.equal(
        capturedEvents.filter(
          (e) => e.event === 'set_piece_routine_edited' && e.properties?.field_group === 'name',
        ).length,
        nameEventsBefore,
      );
      fireEvent.blur(nameInput);
      assert.equal(
        capturedEvents.filter(
          (e) => e.event === 'set_piece_routine_edited' && e.properties?.field_group === 'name',
        ).length,
        nameEventsBefore + 1,
      );
      // Blurring again without editing does not emit
      fireEvent.blur(nameInput);
      assert.equal(
        capturedEvents.filter(
          (e) => e.event === 'set_piece_routine_edited' && e.properties?.field_group === 'name',
        ).length,
        nameEventsBefore + 1,
      );

      // 7. Discrete edits, delete, clone, reset, and throw-in style change
      fireEvent.click(screen.getByRole('button', { name: /More Often/i }));
      fireEvent.click(screen.getByRole('button', { name: /Outswinger/i }));
      fireEvent.click(screen.getByRole('button', { name: /^Far Post$/i }));
      fireEvent.click(screen.getByRole('button', { name: /Delete variant/i }));
      fireEvent.click(screen.getByRole('button', { name: 'Confirm Delete' }));
      fireEvent.click(screen.getByRole('button', { name: /\+ Clone/i }));
      fireEvent.click(screen.getByRole('button', { name: /Reset Defaults/i }));
      fireEvent.click(screen.getByRole('button', { name: 'Confirm Reset' }));

      fireEvent.click(screen.getByRole('button', { name: /^Throw-ins$/i }));
      const atkGroup = screen.getByRole('group', { name: /Attacking Third throw-in style/i });
      const atkShort = (
        Array.from(atkGroup.querySelectorAll('button')) as HTMLButtonElement[]
      ).find((b) => /Short/i.test(b.textContent ?? ''))!;
      fireEvent.click(atkShort);

      for (const expectedEvent of [
        'set_piece_variant_cloned',
        'set_piece_variant_deleted',
        'set_piece_category_reset',
        'set_piece_throw_in_style_changed',
      ]) {
        assert.ok(
          capturedEvents.some((e) => e.event === expectedEvent),
          `Expected ${expectedEvent} to be captured`,
        );
      }
      assert.ok(
        capturedEvents.some(
          (e) =>
            e.event === 'set_piece_throw_in_style_changed' &&
            e.properties?.third === 'attackingThird' &&
            e.properties?.style === 'short',
        ),
      );
      assert.doesNotMatch(
        JSON.stringify(capturedEvents),
        /AFC Ajax|huge-pack\.fmf|bad-magic\.acspr|Near Post Secret/,
      );
    } finally {
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R745: desktop assignment table omits vertical scroll cap, variant pills expose title tooltips and wider desktop max-width, and task selects expose selected option title tooltips', () => {
    render(
      <SetPiecesAndTraining
        players={SAMPLE_SQUAD}
        clubName="AFC Ajax"
        customSetPieceRoutines={undefined}
        onChangeCustomSetPieceRoutines={() => {}}
      />,
    );

    // 1. Desktop DataTable container omits max-h-[32rem] and overflow-y-auto while preserving overflow-x-auto
    const table = harness.document.querySelector('table');
    assert.ok(table, 'Expected desktop set-piece assignment table');
    const scrollContainer = table.parentElement;
    assert.ok(scrollContainer, 'Expected DataTable scroll container');
    assert.match(scrollContainer.className, /\boverflow-x-auto\b/);
    assert.doesNotMatch(scrollContainer.className, /\bmax-h-\[32rem\]\b/);
    assert.doesNotMatch(scrollContainer.className, /\boverflow-y-auto\b/);

    // 2. Variant tab strip pills expose full variant.name title, wrap cleanly on narrow/zoomed screens, and truncate at desktop width
    const variantGroup = screen.getByRole('group', { name: /Routine variants/i });
    const variantButtons = Array.from(
      variantGroup.querySelectorAll('button'),
    ) as HTMLButtonElement[];
    assert.ok(variantButtons.length >= 1, 'Expected at least one variant tab button');
    for (const btn of variantButtons) {
      const titleAttr = btn.getAttribute('title') ?? '';
      assert.ok(titleAttr.length > 0, 'Expected non-empty title attribute on variant pill button');
      assert.match(btn.className, /\bmax-w-full\b/);
      assert.match(btn.className, /\bmin-w-0\b/);
      const labelSpan = btn.querySelector('span');
      assert.ok(labelSpan, 'Expected label span inside variant pill');
      assert.match(labelSpan.className, /\bmin-w-0\b/);
      assert.match(labelSpan.className, /\bbreak-words\b/);
      assert.match(labelSpan.className, /\blg:truncate\b/);
      assert.match(labelSpan.className, /\blg:max-w-60\b/);
      assert.doesNotMatch(labelSpan.className, /\bmax-w-48\b/);
      assert.doesNotMatch(labelSpan.className, /\bmax-w-\[180px\]\b/);
    }

    // 3. Desktop Main Task and Backup Task selects use rebalanced widths, px-2, and native title matching selected option label
    const mainSelects = Array.from(
      table.querySelectorAll('select[aria-label^="Main task for "]'),
    ) as HTMLSelectElement[];
    const backupSelects = Array.from(
      table.querySelectorAll('select[aria-label^="Backup task for "]'),
    ) as HTMLSelectElement[];
    assert.ok(mainSelects.length >= 1, 'Expected desktop main task selects');
    assert.equal(backupSelects.length, mainSelects.length);

    for (const select of mainSelects) {
      const selectedOption = select.options[select.selectedIndex];
      assert.equal(select.getAttribute('title'), selectedOption?.textContent);
      assert.match(select.className, /\bpx-2\b/);
      const td = select.closest('td');
      assert.ok(td && /\bmin-w-56\b/.test(td.className), 'Expected min-w-56 on Main Task cell');
    }
    for (const select of backupSelects) {
      const selectedOption = select.options[select.selectedIndex];
      assert.equal(select.getAttribute('title'), selectedOption?.textContent);
      assert.match(select.className, /\bpx-2\b/);
      const td = select.closest('td');
      assert.ok(td && /\bmin-w-36\b/.test(td.className), 'Expected min-w-36 on Backup Task cell');
    }
  });

  test('R747: enforces 44px mobile touch targets, wrapping priority/specialist rows, and auto-fit option grids for 320px and 200% zoom', () => {
    const { container } = render(
      <SetPiecesAndTraining
        players={SAMPLE_SQUAD}
        clubName="AFC Ajax"
        customSetPieceRoutines={undefined}
        onChangeCustomSetPieceRoutines={() => {}}
      />,
    );

    // 1. All 16 role priority Move up / Move down buttons use 44px mobile width and keep 28px desktop floor
    const priorityList = screen.getByRole('list', { name: /Role group priority order/i });
    const priorityItems = Array.from(priorityList.querySelectorAll('li')) as HTMLLIElement[];
    assert.equal(priorityItems.length, 8);
    const arrowButtons = Array.from(
      priorityList.querySelectorAll('button[aria-label^="Move "]'),
    ) as HTMLButtonElement[];
    assert.equal(arrowButtons.length, 16);
    for (const btn of arrowButtons) {
      const classes = btn.className.split(/\s+/);
      assert.ok(classes.includes('min-h-[44px]'));
      assert.ok(classes.includes('min-w-[44px]'));
      assert.ok(classes.includes('desktop-shell:min-h-[28px]'));
      assert.ok(classes.includes('desktop-shell:min-w-[28px]'));
      assert.ok(!classes.includes('min-w-[36px]'));
    }
    for (const li of priorityItems) {
      assert.match(li.className, /\bflex-wrap\b/);
      const roleLabel = li.querySelector('span.font-medium');
      assert.ok(roleLabel, 'Expected role label span inside priority row');
      assert.doesNotMatch(roleLabel.className, /\btruncate\b/);
      assert.match(roleLabel.className, /\bbreak-words\b/);
    }

    // 2. Desktop md:block table selects meet 44px touch floor on landscape phones while keeping 36px desktop-shell floor
    const table = container.querySelector('table');
    assert.ok(table, 'Expected desktop assignment table');
    const tableSelects = Array.from(table.querySelectorAll('select')) as HTMLSelectElement[];
    assert.ok(tableSelects.length >= 2);
    for (const sel of tableSelects) {
      const classes = sel.className.split(/\s+/);
      assert.ok(classes.includes('min-h-[44px]'));
      assert.ok(classes.includes('desktop-shell:min-h-[36px]'));
    }

    // 3. Option groups (Frequency Weight, Delivery Swing, Routine Strategy) use rem auto-fit grids + break-words buttons
    for (const groupLabel of ['Frequency weight', 'Delivery swing', 'Routine strategy']) {
      const group = screen.getByRole('group', { name: groupLabel });
      assert.match(
        group.className,
        /grid-cols-\[repeat\(auto-fit,minmax\(min\(100%,[\d.]+rem\),1fr\)\)\]/,
      );
      assert.doesNotMatch(group.className, /\bgrid-cols-[23]\b/);
      const btns = Array.from(group.querySelectorAll('button')) as HTMLButtonElement[];
      assert.ok(btns.length >= 2);
      for (const btn of btns) {
        assert.match(btn.className, /\bmin-w-0\b/);
        assert.match(btn.className, /\bbreak-words\b/);
      }
    }

    // 4. Specialist cards wrap headers/rows and allow metric pills to wrap without shrink-0
    const articles = Array.from(container.querySelectorAll('article')).filter((el) =>
      el.querySelector('h2'),
    );
    assert.ok(articles.length >= 1, 'Expected specialist card articles');
    for (const article of articles) {
      const header = article.firstElementChild as HTMLElement | null;
      assert.ok(header && /\bflex-wrap\b/.test(header.className));
      const metricPills = Array.from(article.querySelectorAll('span.font-mono.type-meta'));
      assert.ok(metricPills.length >= 1);
      for (const pill of metricPills) {
        assert.doesNotMatch(pill.className, /\bshrink-0\b/);
        assert.match(pill.className, /\bmax-w-full\b/);
        assert.match(pill.className, /\bwhitespace-normal\b/);
        assert.match(pill.className, /\bbreak-words\b/);
        const row = pill.parentElement;
        assert.ok(row && /\bflex-wrap\b/.test(row.className));
      }
    }

    // 5. Throw-ins 3-Third Style groups also use rem auto-fit grids + break-words buttons
    fireEvent.click(screen.getByRole('button', { name: /^Throw-ins$/i }));
    for (const thirdLabel of [
      'Defensive Third throw-in style',
      'Middle Third throw-in style',
      'Attacking Third throw-in style',
    ]) {
      const group = screen.getByRole('group', { name: thirdLabel });
      assert.match(
        group.className,
        /grid-cols-\[repeat\(auto-fit,minmax\(min\(100%,[\d.]+rem\),1fr\)\)\]/,
      );
      assert.doesNotMatch(group.className, /\bgrid-cols-3\b/);
      for (const btn of Array.from(group.querySelectorAll('button')) as HTMLButtonElement[]) {
        assert.match(btn.className, /\bmin-w-0\b/);
        assert.match(btn.className, /\bbreak-words\b/);
      }
    }
  });

  test('R755: buffers blank Variant Name edits locally, restores on blur, commits replacements, and resyncs on variant switch or reset', () => {
    let latestCustom: Record<string, Array<{ id: string; name: string }>> | undefined;
    let changeCalls = 0;

    function ControlledWrapper() {
      const [custom, setCustom] =
        useState<Parameters<typeof SetPiecesAndTraining>[0]['customSetPieceRoutines']>(undefined);
      return (
        <SetPiecesAndTraining
          players={SAMPLE_SQUAD}
          clubName="AFC Ajax"
          customSetPieceRoutines={custom}
          onChangeCustomSetPieceRoutines={(next) => {
            changeCalls += 1;
            latestCustom = next as typeof latestCustom;
            setCustom(next);
          }}
        />
      );
    }

    render(<ControlledWrapper />);

    const nameInput = screen.getByLabelText(/Variant Name/i) as HTMLInputElement;
    const readNameValue = () => nameInput.value;
    const initialName = readNameValue();
    assert.ok(initialName.trim().length > 0);

    // 1. Clearing to empty or whitespace-only buffers locally without writing blank names to campaign state
    fireEvent.change(nameInput, { target: { value: '' } });
    assert.equal(readNameValue(), '');
    assert.equal(changeCalls, 0);

    fireEvent.change(nameInput, { target: { value: '   ' } });
    assert.equal(readNameValue(), '   ');
    assert.equal(changeCalls, 0);

    // 2. Blurring while blank restores the active routine name cleanly
    fireEvent.blur(nameInput);
    assert.equal(readNameValue(), initialName);
    assert.equal(changeCalls, 0);

    // 3. Clearing and typing a replacement commits the non-empty name immediately
    fireEvent.change(nameInput, { target: { value: '' } });
    assert.equal(readNameValue(), '');
    fireEvent.change(nameInput, { target: { value: 'Near Post Blitz' } });
    assert.equal(readNameValue(), 'Near Post Blitz');
    assert.equal(changeCalls, 1);
    assert.equal(latestCustom?.attacking_corners?.[0]?.name, 'Near Post Blitz');
    fireEvent.blur(nameInput);

    // 4. Clearing draft and then switching variants (and switching back) resyncs to committed names
    fireEvent.click(screen.getByRole('button', { name: /\+ Clone/i }));
    const variantGroup = screen.getByRole('group', { name: /Routine variants/i });
    const variantButtons = Array.from(
      variantGroup.querySelectorAll('button'),
    ) as HTMLButtonElement[];
    assert.equal(variantButtons.length, 3);
    const clonedName = readNameValue();
    assert.ok(clonedName.trim().length > 0);

    fireEvent.change(nameInput, { target: { value: '' } });
    assert.equal(readNameValue(), '');
    assert.equal(latestCustom?.attacking_corners?.length, 3);
    assert.equal(latestCustom?.attacking_corners?.[2]?.name, clonedName);

    fireEvent.click(variantButtons[0]);
    assert.equal(readNameValue(), 'Near Post Blitz');

    // Switching back to cloned variant shows its committed name, not the stale blank draft
    fireEvent.click(variantButtons[2]);
    assert.equal(readNameValue(), clonedName);

    // 5. Clearing draft and confirming Reset Defaults resyncs to auto-generated default name
    fireEvent.change(nameInput, { target: { value: '' } });
    assert.equal(readNameValue(), '');
    fireEvent.click(screen.getByRole('button', { name: /Reset Defaults/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Reset' }));
    assert.equal(readNameValue(), initialName);
  });

  test('R758: Delete variant and Reset Defaults require untimed inline confirmation, restore focus on Cancel/Escape, and disarm on context switch', () => {
    render(<SetPiecesAndTraining players={SAMPLE_SQUAD} clubName="AFC Ajax" />);

    const cloneBtn = screen.getByRole('button', { name: /\+ Clone/i });
    fireEvent.click(cloneBtn);
    assert.match(cloneBtn.textContent ?? '', /3\/3/);

    // First click on Delete variant arms inline confirmation without deleting
    const deleteBtn = screen.getByRole('button', { name: /Delete variant/i });
    fireEvent.click(deleteBtn);
    assert.ok(screen.getByTestId('set-piece-delete-variant-confirm'));
    assert.match(cloneBtn.textContent ?? '', /3\/3/);

    // Escape disarms and restores focus to trigger
    fireEvent.keyDown(harness.window, { key: 'Escape' });
    assert.equal(screen.queryByTestId('set-piece-delete-variant-confirm'), null);
    assert.equal(harness.document.activeElement, deleteBtn);

    // Arm Reset Defaults, then switching phase disarms it silently
    const resetBtn = screen.getByRole('button', { name: /Reset Defaults/i });
    fireEvent.click(resetBtn);
    assert.ok(screen.getByTestId('set-piece-reset-defaults-confirm'));
    fireEvent.click(screen.getByRole('button', { name: /Defending/i }));
    assert.equal(screen.queryByTestId('set-piece-reset-defaults-confirm'), null);

    // Switch back to Attacking, arm Reset Defaults, Cancel restores focus, then Confirm resets
    fireEvent.click(screen.getByRole('button', { name: /Attacking/i }));
    const resetBtnAgain = screen.getByRole('button', { name: /Reset Defaults/i });
    fireEvent.click(resetBtnAgain);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    assert.equal(screen.queryByTestId('set-piece-reset-defaults-confirm'), null);
    assert.equal(harness.document.activeElement, resetBtnAgain);
  });

  test('R759: resets auditDrawerOpen, importedAudit, and importError when clubName changes across saves', async () => {
    const { rerender } = render(
      <SetPiecesAndTraining players={SAMPLE_SQUAD} clubName="AFC Ajax" />,
    );

    const fileInput = screen.getByLabelText(
      /Import FM27 set-piece routine file/i,
    ) as HTMLInputElement;
    const corrupted = new Uint8Array(64).fill(0xde);
    const badFile = {
      name: 'stale-club-routine.acspr',
      size: corrupted.byteLength,
      arrayBuffer: async () => corrupted.buffer,
    } as unknown as File;

    fireEvent.change(fileInput, { target: { files: [badFile] } });
    await waitFor(() => screen.getByRole('alert'));
    assert.ok(screen.getByRole('dialog', { name: /Imported Routine Audit/i }));

    // Switching to another club closes the audit drawer and clears stale error state
    rerender(<SetPiecesAndTraining players={SAMPLE_SQUAD} clubName="KVV Zelzate" />);
    await waitFor(() => {
      assert.equal(screen.queryByRole('dialog', { name: /Imported Routine Audit/i }), null);
      assert.equal(screen.queryByRole('alert'), null);
    });
  });

  test('shows inline alert on empty Variant Name, status notice on blur restore, and clears notice on edit or routine switch', () => {
    render(<SetPiecesAndTraining players={SAMPLE_SQUAD} clubName="AFC Ajax" />);

    const nameInput = screen.getByLabelText(/Variant Name/i) as HTMLInputElement;
    const initialName = nameInput.value;
    assert.ok(initialName.trim().length > 0);
    assert.equal(nameInput.getAttribute('aria-invalid'), null);
    assert.equal(screen.queryByRole('alert'), null);

    // 1. Clearing Variant Name shows aria-invalid, aria-describedby, and inline role="alert"
    fireEvent.change(nameInput, { target: { value: '   ' } });
    assert.equal(nameInput.getAttribute('aria-invalid'), 'true');
    assert.equal(nameInput.getAttribute('aria-describedby'), 'set-piece-variant-name-error');
    const alertEl = screen.getByRole('alert');
    assert.match(alertEl.textContent ?? '', /Enter a variant name/i);

    // 2. Blurring restores activeRoutineName and displays an inline role="status" notice
    fireEvent.blur(nameInput);
    assert.equal(nameInput.value, initialName);
    assert.equal(nameInput.getAttribute('aria-invalid'), null);
    assert.equal(screen.queryByRole('alert'), null);
    assert.equal(nameInput.getAttribute('aria-describedby'), 'set-piece-variant-name-status');
    const statusEl = document.getElementById('set-piece-variant-name-status');
    assert.ok(statusEl);
    assert.equal(statusEl.getAttribute('role'), 'status');
    assert.ok(
      (statusEl.textContent ?? '').includes(`restored "${initialName}"`),
      `Expected revert notice to mention restored "${initialName}", got: ${statusEl.textContent}`,
    );

    // 3. Typing a valid edit clears the revert notice immediately
    fireEvent.change(nameInput, { target: { value: 'Far Post Overload' } });
    assert.equal(document.getElementById('set-piece-variant-name-status'), null);
    assert.equal(nameInput.getAttribute('aria-describedby'), null);

    // 4. Triggering blur restore again and switching variants clears the revert notice
    fireEvent.change(nameInput, { target: { value: '' } });
    fireEvent.blur(nameInput);
    assert.ok(document.getElementById('set-piece-variant-name-status'));

    const variantGroup = screen.getByRole('group', { name: /Routine variants/i });
    const variantButtons = Array.from(
      variantGroup.querySelectorAll('button'),
    ) as HTMLButtonElement[];
    assert.ok(variantButtons.length >= 2);
    fireEvent.click(variantButtons[1]);
    assert.equal(document.getElementById('set-piece-variant-name-status'), null);
  });

  test('R959: injectLazyModuleFault catches SetPiecesAndTraining:SetPieceImportAuditDrawer in OverlayBoundary and recovers via Reload View', async () => {
    const origError = console.error;
    console.error = () => {};
    try {
      const clearFault = injectLazyModuleFault({
        kind: 'component',
        key: 'SetPiecesAndTraining:SetPieceImportAuditDrawer',
        error: new Error('Simulated SetPieceImportAuditDrawer chunk failure'),
        times: Number.POSITIVE_INFINITY,
      });

      const { container } = render(
        <SetPiecesAndTraining players={SAMPLE_SQUAD} clubName="KVV Zelzate" />,
      );

      const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement | null;
      assert.ok(fileInput, 'Expected hidden .fmf file input');
      const badFile = new harness.window.File([new Uint8Array([0x01, 0x02, 0x03])], 'audit.fmf', {
        type: 'application/octet-stream',
      });
      fireEvent.change(fileInput, { target: { files: [badFile] } });

      await screen.findByText('Imported Routine Audit could not load', undefined, {
        timeout: 5000,
      });

      clearFault();
      fireEvent.click(screen.getByRole('button', { name: 'Reload View' }));

      await waitFor(
        () => {
          assert.equal(screen.queryByText('Imported Routine Audit could not load'), null);
        },
        { timeout: 5000 },
      );
    } finally {
      console.error = origError;
      resetLazyModuleFaults();
    }
  });
});
