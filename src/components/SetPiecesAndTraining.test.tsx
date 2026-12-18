/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import {
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  waitFor,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { SetPiecesAndTraining } from './SetPiecesAndTraining';
import { serializeSetPieceRoutineFmf } from '../utils/fmfSetPieceExporter';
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
    assert.ok(dialog.textContent?.includes('FMF v8 · Rev 60'));
    assert.ok(dialog.textContent?.includes('Attacking Corners'));
    assert.ok(dialog.textContent?.includes('ATTACK_CORNER_ROUTINE_TYPE_HANDLER'));
    assert.ok(dialog.textContent?.includes('Slots Matched'));
    assert.ok(screen.getAllByText('Match').length >= 1);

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

    await waitFor(() => {
      assert.ok(screen.getByRole('alert'));
    });

    assert.ok(screen.getByText('broken-routine.acspr'));
    assert.ok(screen.getByText(/Unable to decode FMF v8 routine/i));
    assert.ok(screen.getByText(/magic mismatch/i));
    assert.ok(screen.getByRole('button', { name: /Choose Another File/i }));

    // Main Set Pieces view remains intact behind the drawer
    assert.ok(screen.getByRole('button', { name: 'Corners' }));
  });

  test('R457: export toasts include Football Manager set pieces folder guidance and mobile category picker omits raw extensions', () => {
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
      fireEvent.click(screen.getByRole('button', { name: /Export All Pack \(\.fmf\)/i }));

      assert.equal(messages.length, 2);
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
});
