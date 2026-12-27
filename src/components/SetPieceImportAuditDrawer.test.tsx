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
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { SetPieceImportAuditDrawer } from './SetPieceImportAuditDrawer';
import { resetBodyScrollLockForTests } from '../utils/focusTrap';
import { resetModalStackForTests } from '../hooks/useModalDialog';
import type { ImportedRoutineAuditResult } from '../utils/fmfSetPieceExporter';

function makeAuditFixture(
  overrides: Partial<ImportedRoutineAuditResult> = {},
): ImportedRoutineAuditResult {
  const rows = overrides.rows ?? [
    {
      slotCode: 'AT1',
      roleGroup: 'Primary Aerial Target Near Post',
      instruction: 'Attack Near Post with Aggressive Flick-On Run',
      specialistName: 'Jan Paul van Hecke',
      visibleMetrics: 'JR 16 · HEA 15 · STR 15',
      status: 'match',
      fitReason: 'Strong aerial profile matches the near-post attacker role.',
    },
    {
      slotCode: 'RC1',
      roleGroup: 'Deep Recovery Sweeper',
      instruction: 'Stay Back to Guard Against Counter-Attacks',
      specialistName: 'No strong fit in XI',
      visibleMetrics: 'PAC 11 · POS 12',
      status: 'gap',
      fitReason: 'Pace and recovery positioning fall short of the threshold.',
    },
  ];

  const matchedCount = rows.filter((r) => r.status === 'match').length;
  const gapCount = rows.length - matchedCount;

  return {
    archive: {
      version: 8,
      revision: 60,
      handler: 'acspr',
      category: 'attacking_corners',
      categoryLabel: 'Attacking Corners',
      extension: '.acspr',
      title: 'Near-Post Overload Corner Routine',
      description: '',
      deliveryLabel: 'Inswinging Near Post',
      takerFootLabel: 'Left Footed',
      frequency: 2,
      frequencyLabel: 'Often',
      routine: {
        category: 'attacking_corners',
        handler: 'acspr',
        kind: 0,
        name: 'Near-Post Overload Corner Routine',
        swing: 0,
        strategy: 0,
        groups: [],
        priority: [],
        backups: [],
        frequency: 2,
        opaqueFlags: 0,
      },
      slots: [],
      isPack: false,
      entryCount: 1,
      routines: [],
      entryErrors: [],
    },
    filename: 'brighton-near-post-overload-routine-v2.acspr',
    matchedCount,
    gapCount,
    totalSlots: rows.length,
    rows,
    routines: [
      {
        entryName: 'Near-Post Overload Corner Routine',
        category: 'attacking_corners',
        categoryLabel: 'Attacking Corners',
        extension: '.acspr',
        title: 'Near-Post Overload Corner Routine',
        deliveryLabel: 'Inswinging Near Post',
        takerFootLabel: 'Left Footed',
        frequency: 2,
        frequencyLabel: 'Often',
        matchedCount,
        gapCount,
        totalSlots: rows.length,
        rows,
      },
    ],
    entryErrors: [],
    totalMatchedCount: matchedCount,
    totalGapCount: gapCount,
    totalPackSlots: rows.length,
    ...overrides,
  };
}

describe('R534 SetPieceImportAuditDrawer mobile layout & layering', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    resetBodyScrollLockForTests();
    resetModalStackForTests();
    harness = createComponentTestHarness({ width: 320, height: 568 });
  });

  afterEach(() => {
    harness.cleanup();
    resetBodyScrollLockForTests();
    resetModalStackForTests();
  });

  test('renders at z-[60] with safe-area insets, overscroll-contain, wrapped headers/footer, and stacked mobile comparison rows', () => {
    const audit = makeAuditFixture();
    let closeCalls = 0;
    let importCalls = 0;

    render(
      <SetPieceImportAuditDrawer
        open={true}
        audit={audit}
        error={null}
        clubName="Brighton & Hove Albion"
        onClose={() => {
          closeCalls += 1;
        }}
        onImportAnother={() => {
          importCalls += 1;
        }}
      />,
    );

    const dialog = screen.getByRole('dialog');
    const overlayWrapper = dialog.parentElement as HTMLElement;
    assert.equal(overlayWrapper.classList.contains('z-[60]'), true);
    assert.equal(overlayWrapper.classList.contains('z-40'), false);

    // Desktop slide-over width preserved
    assert.match(dialog.className, /sm:w-\[460px\]/);

    // Header and footer have safe-area inset padding; body has overscroll-contain
    const header = dialog.children[0] as HTMLElement;
    const body = dialog.children[1] as HTMLElement;
    const footer = dialog.children[2] as HTMLElement;
    assert.match(header.className, /env\(safe-area-inset-top\)/);
    assert.match(body.className, /\boverscroll-contain\b/);
    assert.match(footer.className, /env\(safe-area-inset-bottom\)/);
    assert.match(footer.className, /\bflex-wrap\b/);

    // Read-only banner and slot section header wrap cleanly on narrow viewports
    const readOnlyLabel = screen.getByText(/Read-only · Brighton & Hove Albion/);
    assert.match((readOnlyLabel.parentElement as HTMLElement).className, /\bflex-wrap\b/);

    const slotHeader = screen.getByText('Imported Role Slots vs. Squad Specialists');
    assert.match((slotHeader.parentElement as HTMLElement).className, /\bflex-wrap\b/);

    // Comparison rows stack on mobile and switch to horizontal on sm:
    const roleLabel = screen.getByText('Primary Aerial Target Near Post');
    assert.match(roleLabel.className, /\bbreak-words\b/);
    assert.doesNotMatch(roleLabel.className, /\btruncate\b/);

    const instructionLabel = screen.getByText('Attack Near Post with Aggressive Flick-On Run');
    assert.match(instructionLabel.className, /\bbreak-words\b/);
    assert.doesNotMatch(instructionLabel.className, /\btruncate\b/);

    const leftColumn = instructionLabel.parentElement as HTMLElement;
    const comparisonRow = leftColumn.parentElement as HTMLElement;
    assert.match(comparisonRow.className, /\bflex-col\b/);
    assert.match(comparisonRow.className, /\bsm:flex-row\b/);
    assert.match(comparisonRow.className, /\bsm:items-center\b/);
    assert.match(comparisonRow.className, /\bsm:justify-between\b/);

    // Specialist group wraps on mobile and aligns left -> right on sm:
    const specialistName = screen.getByText('Jan Paul van Hecke');
    const specialistTextBlock = specialistName.parentElement as HTMLElement;
    assert.match(specialistTextBlock.className, /\btext-left\b/);
    assert.match(specialistTextBlock.className, /\bsm:text-right\b/);
    const specialistGroup = specialistTextBlock.parentElement as HTMLElement;
    assert.match(specialistGroup.className, /\bflex-wrap\b/);
    assert.match(specialistGroup.className, /\bsm:flex-nowrap\b/);
    assert.match(specialistGroup.className, /\bsm:justify-end\b/);
    assert.match(specialistGroup.className, /\bsm:shrink-0\b/);

    // Footer actions remain interactive
    fireEvent.click(screen.getByText('Import Another File'));
    assert.equal(importCalls, 1);

    fireEvent.keyDown(window, { key: 'Escape' });
    assert.equal(closeCalls, 1);
  });

  test('acquires body scroll lock while open and releases it on close and unmount', () => {
    const audit = makeAuditFixture();
    document.body.style.overflow = '';

    const { rerender, unmount } = render(
      <SetPieceImportAuditDrawer
        open={false}
        audit={audit}
        error={null}
        clubName="Brighton"
        onClose={() => {}}
        onImportAnother={() => {}}
      />,
    );
    assert.equal(document.body.style.overflow, '');

    // Opening locks body scroll
    rerender(
      <SetPieceImportAuditDrawer
        open={true}
        audit={audit}
        error={null}
        clubName="Brighton"
        onClose={() => {}}
        onImportAnother={() => {}}
      />,
    );
    assert.equal(document.body.style.overflow, 'hidden');

    // Closing releases body scroll lock
    rerender(
      <SetPieceImportAuditDrawer
        open={false}
        audit={audit}
        error={null}
        clubName="Brighton"
        onClose={() => {}}
        onImportAnother={() => {}}
      />,
    );
    assert.equal(document.body.style.overflow, '');

    // Re-opening and unmounting while open must also release body scroll lock
    rerender(
      <SetPieceImportAuditDrawer
        open={true}
        audit={audit}
        error={null}
        clubName="Brighton"
        onClose={() => {}}
        onImportAnother={() => {}}
      />,
    );
    assert.equal(document.body.style.overflow, 'hidden');

    unmount();
    assert.equal(document.body.style.overflow, '');
  });

  test('renders error and empty-slot states cleanly', () => {
    let importCalls = 0;
    const { rerender } = render(
      <SetPieceImportAuditDrawer
        open={true}
        audit={null}
        error={{
          filename: 'corrupted-very-long-set-piece-routine-filename.fmf',
          message: 'Archive header is truncated or not a valid FM27 FMF v8 file.',
        }}
        clubName="Brighton"
        onClose={() => {}}
        onImportAnother={() => {
          importCalls += 1;
        }}
      />,
    );

    const alert = screen.getByRole('alert');
    assert.match(alert.textContent ?? '', /Could not import set-piece file/);
    assert.match(alert.textContent ?? '', /Archive header is truncated/);
    fireEvent.click(screen.getByText('Choose Another File'));
    assert.equal(importCalls, 1);

    // Empty slots state
    const emptyAudit = makeAuditFixture({ rows: [] });
    rerender(
      <SetPieceImportAuditDrawer
        open={true}
        audit={emptyAudit}
        error={null}
        clubName="Brighton"
        onClose={() => {}}
        onImportAnother={() => {}}
      />,
    );
    assert.ok(screen.getByText('No active role slots were found in this routine file.'));
  });

  test('R718: renders Audit preview label and Load into Editor action when onLoadIntoEditor is provided and invokes it with active entry index', () => {
    let loadedIndex: number | null = null;
    const audit = makeAuditFixture();
    render(
      <SetPieceImportAuditDrawer
        open={true}
        audit={audit}
        error={null}
        clubName="Brighton"
        onClose={() => {}}
        onImportAnother={() => {}}
        onLoadIntoEditor={(idx) => {
          loadedIndex = idx;
        }}
      />,
    );

    assert.ok(screen.getByText(/Audit preview · Brighton/));
    assert.equal(screen.queryByText(/Read-only · Brighton/), null);

    const loadBtn = screen.getByRole('button', { name: /Load into Editor/i });
    fireEvent.click(loadBtn);
    assert.equal(loadedIndex, 0);
  });

  test('R758: arms inline overwrite confirmation naming replaced variant at 3-variant cap and disarms on Escape without closing drawer', () => {
    let loadedIndex: number | null = null;
    let closeCalls = 0;
    const audit = makeAuditFixture();

    render(
      <SetPieceImportAuditDrawer
        open={true}
        audit={audit}
        error={null}
        clubName="Brighton"
        onClose={() => {
          closeCalls += 1;
        }}
        onImportAnother={() => {}}
        onLoadIntoEditor={(idx) => {
          loadedIndex = idx;
        }}
        overwriteTargetByCategory={{
          attacking_corners: {
            variantCount: 3,
            replacedVariantName: 'Far-Post Overload Variant 3',
          },
        }}
      />,
    );

    const loadBtn = screen.getByRole('button', { name: /Load into Editor/i });
    fireEvent.click(loadBtn);
    assert.equal(loadedIndex, null);

    const confirmBox = screen.getByTestId('audit-overwrite-confirm');
    assert.match(confirmBox.textContent ?? '', /already has 3 variants/i);
    assert.match(confirmBox.textContent ?? '', /Far-Post Overload Variant 3/);

    // Escape disarms confirmation without closing the drawer and restores focus
    fireEvent.keyDown(window, { key: 'Escape' });
    assert.equal(closeCalls, 0);
    assert.equal(screen.queryByTestId('audit-overwrite-confirm'), null);
    assert.equal(document.activeElement, loadBtn);

    // Re-arm and confirm replacement
    fireEvent.click(loadBtn);
    fireEvent.click(screen.getByRole('button', { name: 'Replace Variant' }));
    assert.equal(loadedIndex, 0);
    assert.ok(
      screen
        .getAllByRole('status')
        .some((el: HTMLElement) =>
          /Replaced "Far-Post Overload Variant 3"/i.test(el.textContent ?? ''),
        ),
    );
  });

  test('R740: emits set_piece_audit_routine_switched when switching pack routines and ignores clicking the active routine', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../utils/telemetry');
    const { resetUsageSignalStateForTests } = await import('../utils/usageSignals');

    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    try {
      await initTelemetry(
        { posthogKey: 'phc_r740_audit_drawer_test' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              captured.push({ event, properties });
            },
          }),
        },
      );

      const base = makeAuditFixture();
      const packAudit = makeAuditFixture({
        archive: {
          ...base.archive,
          isPack: true,
          entryCount: 2,
        },
        routines: [
          base.routines[0],
          {
            ...base.routines[0],
            entryName: 'Defending Corners Zonal',
            category: 'defending_corners',
            categoryLabel: 'Defending Corners',
            extension: '.dcspr',
            title: 'Defending Corners Zonal',
          },
        ],
      });

      render(
        <SetPieceImportAuditDrawer
          open={true}
          audit={packAudit}
          error={null}
          clubName="Brighton"
          onClose={() => {}}
          onImportAnother={() => {}}
        />,
      );

      // Clicking the already-active routine (index 0) does not emit
      fireEvent.click(screen.getByRole('button', { name: /Attacking Corners/i }));
      assert.equal(captured.length, 0);

      // Clicking the second routine emits set_piece_audit_routine_switched with category
      fireEvent.click(screen.getByRole('button', { name: /Defending Corners/i }));
      assert.deepEqual(captured, [
        {
          event: 'set_piece_audit_routine_switched',
          properties: {
            app_version: '1.0.0',
            category: 'defending_corners',
          },
        },
      ]);
      assert.doesNotMatch(JSON.stringify(captured), /Brighton|Defending Corners Zonal/);
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('R877: renders Load into Editor as the sole solid emerald primary button and demotes Close Audit to secondary outline', () => {
    const audit = makeAuditFixture();
    const { container } = render(
      <SetPieceImportAuditDrawer
        open={true}
        audit={audit}
        error={null}
        clubName="Brighton"
        onClose={() => {}}
        onImportAnother={() => {}}
        onLoadIntoEditor={() => {}}
      />,
    );

    const primaryEmeraldButtons = Array.from(container.querySelectorAll('button')).filter((btn) =>
      /(?:^|\s)bg-emerald-500(?:\s|$)/.test(btn.className),
    );
    assert.equal(primaryEmeraldButtons.length, 1);
    assert.match(primaryEmeraldButtons[0].textContent ?? '', /Load into Editor/i);

    const closeBtn = screen.getByRole('button', { name: 'Close Audit' });
    assert.doesNotMatch(closeBtn.className, /(?:^|\s)bg-emerald-500(?:\s|$)/);
    assert.match(closeBtn.className, /\bmin-h-\[44px\]/);
    assert.match(closeBtn.className, /\bdesktop-shell:min-h-\[36px\]/);
    assert.match(closeBtn.className, /\bfocus-visible:ring-2\b/);
  });
});
