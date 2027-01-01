/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { useEffect } from 'react';
import {
  act,
  createComponentTestHarness,
  fireEvent,
  render,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { BulkSelectionBar } from '../components/BulkSelectionBar';
import { DataTable, type DataTableColumn } from '../components/DataTable';
import { MetricInfoPopover } from '../components/MetricInfoPopover';
import { PwaStatusBanners } from '../components/PwaStatusBanners';
import { SelectionCompareDock } from '../components/recruitment/SelectionCompareDock';
import { SquadCompareView } from '../components/squad/SquadCompareView';
import { SquadDataTable } from '../components/squad/SquadDataTable';
import { buildEnrichedSquadRows, SQUAD_VIEW_PRESETS } from './squadViewHelpers';
import { CompareTrayProvider, useCompareTray } from '../context/CompareTrayContext';
import { CurrencyProvider } from '../context/CurrencyContext';
import type { PlayerRecord } from '../types/fm27';
import {
  clearRootScrollOffsetVar,
  getBottomDockOffsetPx,
  getSubHeaderOffsetPx,
  measureBottomOverlayOccupiedPx,
  measureElementHeightPx,
  registerBottomOverlayOffset,
  registerSubHeaderOffset,
  resetViewportScrollOffsetsForTest,
  setRootScrollOffsetVar,
  unregisterBottomOverlayOffset,
  unregisterSubHeaderOffset,
} from './viewportScrollOffsets';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function makePlayer(id: string, uid: number, name: string): PlayerRecord {
  return {
    id,
    uid,
    name,
    number: 9,
    position: 'ST (C)',
    apps: '9',
    minutes: 800,
    rating: 7.2,
    goals: 8,
    xG: 6.5,
    xGPer90: 0.72,
    assists: 2,
    xA: 1.4,
    xAPer90: 0.16,
    drbPer90: 1.5,
    prPassesPer90: 2.0,
    hdrPct: 50,
    intPer90: 0.3,
    tckPct: 55,
    personality: 'Resolute',
    age: 24,
    ability: 4.0,
    potential: 4.5,
    expires: '2029-06-30',
    nation: 'ENG',
    wagePw: 50000,
    status: 'Starter',
    sharpness: 92,
    ipRole: 'Advanced Forward',
    oopRole: 'Pressing Forward',
    notes: '',
    morale: 'Good',
    condition: 95,
    attributes: {
      finishing: 16,
      pace: 15,
      acceleration: 15,
      composure: 14,
      offTheBall: 15,
    },
  };
}

function mockElementRect(
  el: Element,
  rect: { top: number; bottom: number; height: number; width?: number },
): void {
  Object.defineProperty(el, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({
      x: 0,
      y: rect.top,
      top: rect.top,
      bottom: rect.bottom,
      left: 0,
      right: rect.width ?? 320,
      width: rect.width ?? 320,
      height: rect.height,
      toJSON: () => ({}),
    }),
  });
}

describe('R380: viewportScrollOffsets pure registry and measurement math', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
    resetViewportScrollOffsetsForTest();
  });

  afterEach(() => {
    resetViewportScrollOffsetsForTest();
    harness.cleanup();
  });

  test('measureBottomOverlayOccupiedPx computes viewport-bottom clearance, handles hidden elements, and falls back when layoutless', () => {
    assert.equal(measureBottomOverlayOccupiedPx({ top: 0, bottom: 0, height: 0 }, 720), 0);
    assert.equal(measureBottomOverlayOccupiedPx({ top: 640, bottom: 704, height: 64 }, 720), 80);
    assert.equal(
      measureBottomOverlayOccupiedPx({ top: 520.2, bottom: 576.2, height: 56 }, 720),
      200,
    );
    assert.equal(measureBottomOverlayOccupiedPx({ top: 0, bottom: 56.4, height: 56.4 }, 720), 57);
    assert.equal(
      measureBottomOverlayOccupiedPx({ top: Number.NaN, bottom: 0, height: -5 }, 720),
      0,
    );
  });

  test('measureElementHeightPx rounds positive heights up and clamps non-positive values to 0', () => {
    assert.equal(measureElementHeightPx({ height: 63.1 }), 64);
    assert.equal(measureElementHeightPx({ height: 0 }), 0);
    assert.equal(measureElementHeightPx({ height: -12 }), 0);
    assert.equal(measureElementHeightPx({ height: Number.NaN }), 0);
  });

  test('bottom overlay registry tracks max across stacked overlays and zeroes cleanly on unregister', () => {
    assert.equal(registerBottomOverlayOffset('compare-dock', 84), 84);
    assert.equal(document.documentElement.style.getPropertyValue('--bottom-dock-offset'), '84px');
    assert.equal(getBottomDockOffsetPx(), 84);

    assert.equal(registerBottomOverlayOffset('bulk-bar', 196), 196);
    assert.equal(document.documentElement.style.getPropertyValue('--bottom-dock-offset'), '196px');

    assert.equal(unregisterBottomOverlayOffset('bulk-bar'), 84);
    assert.equal(document.documentElement.style.getPropertyValue('--bottom-dock-offset'), '84px');

    // Setting a registered overlay to 0 removes it from the active map
    assert.equal(registerBottomOverlayOffset('compare-dock', 0), 0);
    assert.equal(document.documentElement.style.getPropertyValue('--bottom-dock-offset'), '0px');
    assert.equal(getBottomDockOffsetPx(), 0);
  });

  test('sub-header registry publishes --sub-header-offset and zeroes cleanly on unregister', () => {
    assert.equal(registerSubHeaderOffset('squad-compare-vs-header', 72), 72);
    assert.equal(document.documentElement.style.getPropertyValue('--sub-header-offset'), '72px');
    assert.equal(getSubHeaderOffsetPx(), 72);

    assert.equal(registerSubHeaderOffset('squad-compare-vs-header', 0), 0);
    assert.equal(document.documentElement.style.getPropertyValue('--sub-header-offset'), '0px');

    registerSubHeaderOffset('squad-compare-vs-header', 90);
    assert.equal(unregisterSubHeaderOffset('squad-compare-vs-header'), 0);
    assert.equal(document.documentElement.style.getPropertyValue('--sub-header-offset'), '0px');
  });

  test('setRootScrollOffsetVar and clearRootScrollOffsetVar update documentElement style', () => {
    setRootScrollOffsetVar('--app-header-offset', '64px');
    assert.equal(document.documentElement.style.getPropertyValue('--app-header-offset'), '64px');
    clearRootScrollOffsetVar('--app-header-offset');
    assert.equal(document.documentElement.style.getPropertyValue('--app-header-offset'), '');
  });
});

describe('R380: DOM integration for bottom docks, sticky VS header, and DataTable scroll-padding', () => {
  let harness: ComponentTestHarness;
  const originalInnerHeight = window.innerHeight;

  beforeEach(() => {
    harness = createComponentTestHarness();
    resetViewportScrollOffsetsForTest();
    Object.defineProperty(window, 'innerHeight', {
      configurable: true,
      writable: true,
      value: 720,
    });
  });

  afterEach(() => {
    Object.defineProperty(window, 'innerHeight', {
      configurable: true,
      writable: true,
      value: originalInnerHeight,
    });
    resetViewportScrollOffsetsForTest();
    harness.cleanup();
  });

  test('BulkSelectionBar publishes --bottom-dock-offset, re-measures when stacked, and zeroes on hide/unmount', () => {
    const view = render(
      <BulkSelectionBar selectedCount={2} onClear={() => {}} hasCompareDock={false} />,
    );
    const bar = view.container.querySelector('[data-testid="bulk-selection-bar"]');
    assert.ok(bar);
    mockElementRect(bar, { top: 644, bottom: 704, height: 60 });
    window.dispatchEvent(new Event('resize'));
    assert.equal(document.documentElement.style.getPropertyValue('--bottom-dock-offset'), '76px');

    // Simulate stacking above SelectionCompareDock
    mockElementRect(bar, { top: 516, bottom: 576, height: 60 });
    view.rerender(<BulkSelectionBar selectedCount={2} onClear={() => {}} hasCompareDock={true} />);
    assert.equal(document.documentElement.style.getPropertyValue('--bottom-dock-offset'), '204px');

    // Clearing selection zeroes --bottom-dock-offset
    view.rerender(<BulkSelectionBar selectedCount={0} onClear={() => {}} hasCompareDock={false} />);
    assert.equal(document.documentElement.style.getPropertyValue('--bottom-dock-offset'), '0px');
  });

  test('PwaStatusBanners publishes --bottom-dock-offset while install banner is visible and zeroes on dismiss/unmount', () => {
    const view = render(
      <PwaStatusBanners
        isOnline
        clubName="Arsenal"
        hasLoadedSave
        showUpdateBanner={false}
        onApplyUpdate={() => {}}
        onDismissUpdate={() => {}}
        showInstallBanner
        canPromptInstall
        isIosSafari={false}
        onPromptInstall={() => {}}
        onDismissInstall={() => {}}
      />,
    );
    const fixedWrapper = view.container.querySelector('.fixed');
    assert.ok(fixedWrapper);
    mockElementRect(fixedWrapper, { top: 560, bottom: 648, height: 88 });
    window.dispatchEvent(new Event('resize'));
    assert.equal(document.documentElement.style.getPropertyValue('--bottom-dock-offset'), '160px');

    view.unmount();
    assert.equal(document.documentElement.style.getPropertyValue('--bottom-dock-offset'), '0px');
  });

  test('SelectionCompareDock publishes --bottom-dock-offset when compare tray is populated and zeroes on unmount', () => {
    const playerA = makePlayer('p1', 101, 'Bukayo Saka');
    const SeedTray: React.FC = () => {
      const tray = useCompareTray();
      useEffect(() => {
        if (tray.targets.length === 0) {
          tray.toggle({
            uid: playerA.uid!,
            name: playerA.name,
            age: playerA.age,
            nationality: 'England',
            primaryPosition: playerA.position,
            isFreeAgent: false,
            contractExpiryMonths: 24,
            demandedWageEur: 50000,
            attributes: playerA.attributes,
          });
        }
      }, [tray]);
      return null;
    };

    const view = render(
      <CompareTrayProvider>
        <SeedTray />
        <SelectionCompareDock auditPlayers={[playerA]} />
      </CompareTrayProvider>,
    );

    const mobileAside = view.container.querySelector('aside[aria-label="Player comparison dock"]');
    assert.ok(mobileAside);
    mockElementRect(mobileAside, { top: 632, bottom: 708, height: 76 });
    window.dispatchEvent(new Event('resize'));
    assert.equal(document.documentElement.style.getPropertyValue('--bottom-dock-offset'), '88px');
    assert.equal(
      document.documentElement.style.getPropertyValue('--bottom-overlay-compare-height'),
      '76px',
    );

    view.unmount();
    assert.equal(document.documentElement.style.getPropertyValue('--bottom-dock-offset'), '0px');
    assert.equal(
      document.documentElement.style.getPropertyValue('--bottom-overlay-compare-height'),
      '0px',
    );
  });

  test('R911: desktop compare dock stays single-row with max-w-32 chips, full-name tooltips, and aria-labels', () => {
    const players = [
      makePlayer('p1', 101, 'Callum Mercer'),
      makePlayer('p2', 102, 'Lukas Lindner'),
      makePlayer('p3', 103, 'Tomasz Kowalski'),
    ];
    const SeedThree: React.FC = () => {
      const tray = useCompareTray();
      useEffect(() => {
        if (tray.targets.length === 0) {
          for (const p of players) {
            tray.toggle({
              uid: p.uid!,
              name: p.name,
              age: p.age,
              nationality: 'England',
              primaryPosition: p.position,
              isFreeAgent: false,
              contractExpiryMonths: 24,
              demandedWageEur: 50000,
              attributes: p.attributes,
            });
          }
        }
      }, [tray]);
      return null;
    };

    const view = render(
      <CompareTrayProvider>
        <SeedThree />
        <SelectionCompareDock auditPlayers={players} />
      </CompareTrayProvider>,
    );

    const desktopWrapper = view.container.querySelector('.hidden.desktop-shell\\:block');
    assert.ok(desktopWrapper, 'Expected desktop compare dock wrapper');
    const desktopDock = desktopWrapper.querySelector('.fixed');
    assert.ok(desktopDock, 'Expected fixed desktop compare dock container');
    assert.match(desktopDock.className, /\bmax-w-4xl\b/);
    assert.match(desktopDock.className, /\bflex-nowrap\b/);
    assert.match(desktopDock.className, /\bgap-3\b/);
    assert.doesNotMatch(desktopDock.className, /\bmax-w-xl\b/);
    assert.doesNotMatch(desktopDock.className, /\bflex-wrap\b/);

    const labelSpan = desktopDock.querySelector('span');
    assert.ok(labelSpan);
    assert.match(labelSpan.className, /\bwhitespace-nowrap\b/);
    assert.match(labelSpan.className, /\bshrink-0\b/);

    for (const p of players) {
      const chipBtn = desktopDock.querySelector(
        `button[aria-label="Remove ${p.name} from comparison"]`,
      ) as HTMLButtonElement | null;
      assert.ok(chipBtn, `Expected desktop chip button for ${p.name}`);
      assert.equal(chipBtn.getAttribute('title'), `Remove ${p.name} from tray`);
      assert.match(chipBtn.className, /\bmin-h-\[44px\]/);
      assert.match(chipBtn.className, /\bdesktop-shell:min-h-\[36px\]/);
      const nameSpan = chipBtn.querySelector('span');
      assert.ok(nameSpan);
      assert.match(nameSpan.className, /\btruncate\b/);
      assert.match(nameSpan.className, /\bmax-w-32\b/);
      const iconSvg = chipBtn.querySelector('svg');
      assert.equal(iconSvg?.getAttribute('aria-hidden'), 'true');
    }

    view.unmount();
  });

  test('R472: PwaStatusBanners yields while BulkSelectionBar or SelectionCompareDock is active and restores once docks close', () => {
    const view = render(
      <>
        <PwaStatusBanners
          isOnline
          clubName="Arsenal"
          hasLoadedSave
          showUpdateBanner={false}
          onApplyUpdate={() => {}}
          onDismissUpdate={() => {}}
          showInstallBanner
          canPromptInstall
          isIosSafari={false}
          onPromptInstall={() => {}}
          onDismissInstall={() => {}}
        />
        <BulkSelectionBar selectedCount={0} onClear={() => {}} hasCompareDock={false} />
      </>,
    );

    assert.ok(
      view.container.querySelector('[aria-label="Install FM27 Command Hub"]'),
      'Install banner should render when no task bottom dock is active',
    );

    // Showing BulkSelectionBar suppresses the floating install banner
    view.rerender(
      <>
        <PwaStatusBanners
          isOnline
          clubName="Arsenal"
          hasLoadedSave
          showUpdateBanner={false}
          onApplyUpdate={() => {}}
          onDismissUpdate={() => {}}
          showInstallBanner
          canPromptInstall
          isIosSafari={false}
          onPromptInstall={() => {}}
          onDismissInstall={() => {}}
        />
        <BulkSelectionBar selectedCount={2} onClear={() => {}} hasCompareDock={false} />
      </>,
    );
    assert.equal(
      view.container.querySelector('[aria-label="Install FM27 Command Hub"]'),
      null,
      'Install banner must yield while BulkSelectionBar is active',
    );

    // Closing BulkSelectionBar restores the install banner
    view.rerender(
      <>
        <PwaStatusBanners
          isOnline
          clubName="Arsenal"
          hasLoadedSave
          showUpdateBanner={false}
          onApplyUpdate={() => {}}
          onDismissUpdate={() => {}}
          showInstallBanner
          canPromptInstall
          isIosSafari={false}
          onPromptInstall={() => {}}
          onDismissInstall={() => {}}
        />
        <BulkSelectionBar selectedCount={0} onClear={() => {}} hasCompareDock={false} />
      </>,
    );
    assert.ok(
      view.container.querySelector('[aria-label="Install FM27 Command Hub"]'),
      'Install banner should restore once BulkSelectionBar closes',
    );

    // Registering a compare-dock layer publishes independent --bottom-overlay-compare-height and suppresses install banner
    act(() => {
      registerBottomOverlayOffset('selection-compare-dock-mobile', 94, {
        heightPx: 82,
        layer: 'compare-dock',
        active: true,
      });
    });
    assert.equal(
      document.documentElement.style.getPropertyValue('--bottom-overlay-compare-height'),
      '82px',
    );
    assert.equal(document.documentElement.style.getPropertyValue('--bottom-dock-offset'), '94px');
    assert.equal(
      view.container.querySelector('[aria-label="Install FM27 Command Hub"]'),
      null,
      'Install banner must yield while SelectionCompareDock is active',
    );

    act(() => {
      unregisterBottomOverlayOffset('selection-compare-dock-mobile');
    });
    assert.equal(
      document.documentElement.style.getPropertyValue('--bottom-overlay-compare-height'),
      '0px',
    );
    assert.ok(
      view.container.querySelector('[aria-label="Install FM27 Command Hub"]'),
      'Install banner should restore once SelectionCompareDock closes',
    );

    view.unmount();
  });

  test('SquadCompareView publishes --sub-header-offset for its sticky VS header and zeroes on unmount', () => {
    const playerA = makePlayer('p1', 101, 'Bukayo Saka');
    const playerB = makePlayer('p2', 102, 'Martin Odegaard');

    const view = render(
      <CurrencyProvider currencySymbol="£">
        <SquadCompareView players={[playerA, playerB]} />
      </CurrencyProvider>,
    );

    const stickyHeader = view.container.querySelector('.sticky');
    assert.ok(stickyHeader);
    mockElementRect(stickyHeader, { top: 64, bottom: 138, height: 74 });
    window.dispatchEvent(new Event('resize'));
    assert.equal(document.documentElement.style.getPropertyValue('--sub-header-offset'), '74px');

    view.unmount();
    assert.equal(document.documentElement.style.getPropertyValue('--sub-header-offset'), '0px');
  });

  test('R979: SquadCompareView resets --sub-header-offset to 0px when unstuck on compact 3-player, tall 2-player, or short viewports', () => {
    const playerA = makePlayer('p1', 101, 'Bukayo Saka');
    const playerB = makePlayer('p2', 102, 'Martin Odegaard');
    const playerC = makePlayer('p3', 103, 'Declan Rice');

    const origWidth = window.innerWidth;
    const origHeight = window.innerHeight;
    const setViewport = (w: number, h: number) => {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: w });
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: h });
    };

    try {
      setViewport(390, 844);
      const view = render(
        <CurrencyProvider currencySymbol="£">
          <SquadCompareView players={[playerA, playerB, playerC]} />
        </CurrencyProvider>,
      );

      const header = view.container.querySelector('[data-testid="squad-compare-vs-header"]');
      assert.ok(header);
      mockElementRect(header, { top: 56, bottom: 130, height: 74 });
      fireEvent(window, new Event('resize'));
      assert.equal(document.documentElement.style.getPropertyValue('--sub-header-offset'), '74px');

      // Tall 2-player header (>35% of 844px = 295.4px) unsticks and zeroes --sub-header-offset
      mockElementRect(header, { top: 56, bottom: 456, height: 400 });
      fireEvent(window, new Event('resize'));
      assert.match(header.className, /\bstatic\b/);
      assert.match(header.className, /\bdesktop-shell:sticky\b/);
      assert.equal(document.documentElement.style.getPropertyValue('--sub-header-offset'), '0px');

      // Shrink back to normal height: re-sticks in 2-player portrait
      mockElementRect(header, { top: 56, bottom: 130, height: 74 });
      fireEvent(window, new Event('resize'));
      assert.equal(document.documentElement.style.getPropertyValue('--sub-header-offset'), '74px');

      // Adding 3rd player on compact viewport unsticks and zeroes --sub-header-offset
      fireEvent.click(view.getByRole('button', { name: 'Add 3rd player to comparison' }));
      assert.match(header.className, /\bstatic\b/);
      assert.equal(document.documentElement.style.getPropertyValue('--sub-header-offset'), '0px');

      // Short landscape viewport (844x390) keeps --sub-header-offset at 0px even after removing 3rd player
      setViewport(844, 390);
      fireEvent.click(view.getByRole('button', { name: 'Remove third player' }));
      fireEvent(window, new Event('resize'));
      assert.equal(document.documentElement.style.getPropertyValue('--sub-header-offset'), '0px');

      view.unmount();
    } finally {
      setViewport(origWidth, origHeight);
    }
  });

  test('DataTable applies default scroll-pt-* utility and live measured thead scrollPaddingTop in both wrapped and bare modes', () => {
    interface Row {
      id: string;
      name: string;
    }
    const columns: DataTableColumn<Row>[] = [
      { id: 'name', header: 'Player', render: (row) => row.name },
    ];
    const rows: Row[] = [{ id: '1', name: 'Bukayo Saka' }];

    const wrapped = render(
      <DataTable
        label="Squad"
        columns={columns}
        rows={rows}
        getRowKey={(r) => r.id}
        containerClassName="overflow-x-auto overflow-y-auto max-h-[70vh]"
      />,
    );
    const region = wrapped.container.querySelector('[data-scrollable-table-region="true"]');
    assert.ok(region);
    assert.match(region.className, /\bscroll-pt-12\b/);

    const bareView = render(
      <DataTable
        bare
        dense
        label="Dense table"
        columns={columns}
        rows={rows}
        getRowKey={(r) => r.id}
        containerClassName="overflow-x-auto overflow-y-auto max-h-[75vh]"
      />,
    );
    const bareContainer = bareView.container.firstElementChild as HTMLElement | null;
    assert.ok(bareContainer);
    assert.match(bareContainer.className, /\bscroll-pt-10\b/);

    // Explicit scroll-pt-* from caller is preserved without duplication
    const customView = render(
      <DataTable
        bare
        label="Custom scroll padding"
        columns={columns}
        rows={rows}
        getRowKey={(r) => r.id}
        containerClassName="overflow-y-auto scroll-pt-16"
      />,
    );
    const customContainer = customView.container.firstElementChild as HTMLElement | null;
    assert.ok(customContainer);
    assert.match(customContainer.className, /\bscroll-pt-16\b/);
    assert.doesNotMatch(customContainer.className, /\bscroll-pt-12\b/);
  });

  test('R529: DataTable defaults sr-only caption to label, honors explicit caption overrides, and skips blank captions', () => {
    interface Row {
      id: string;
      name: string;
    }
    const columns: DataTableColumn<Row>[] = [
      { id: 'name', header: 'Player', render: (row) => row.name },
    ];
    const rows: Row[] = [{ id: '1', name: 'Declan Rice' }];

    const fallbackView = render(
      <DataTable label="Staff directory" columns={columns} rows={rows} getRowKey={(r) => r.id} />,
    );
    const fallbackCaption = fallbackView.container.querySelector('table > caption');
    assert.ok(fallbackCaption);
    assert.equal(fallbackCaption.className, 'sr-only');
    assert.equal(fallbackCaption.textContent, 'Staff directory');

    const overrideView = render(
      <DataTable
        label="Squad table"
        caption="Squad roster sorted by ability"
        columns={columns}
        rows={rows}
        getRowKey={(r) => r.id}
      />,
    );
    const overrideCaption = overrideView.container.querySelector('table > caption');
    assert.ok(overrideCaption);
    assert.equal(overrideCaption.textContent, 'Squad roster sorted by ability');

    const blankView = render(
      <DataTable label="   " columns={columns} rows={rows} getRowKey={(r) => r.id} />,
    );
    assert.equal(blankView.container.querySelector('table > caption'), null);
  });

  test('WCAG 2.2 SC 1.3.1: DataTable renders <th scope="row"> with font-normal when rowHeader is true and <td> otherwise', () => {
    interface Row {
      id: string;
      rank: number;
      name: string;
      points: number;
    }
    const columns: DataTableColumn<Row>[] = [
      { id: 'rank', header: '#', align: 'right', render: (row) => row.rank },
      {
        id: 'name',
        header: 'Club',
        align: 'left',
        rowHeader: true,
        stickyLeft: true,
        cellClassName: 'text-slate-100',
        render: (row) => row.name,
      },
      {
        id: 'points',
        header: 'Pts',
        align: 'right',
        rowHeader: false,
        render: (row) => row.points,
      },
    ];
    const rows: Row[] = [
      { id: '1', rank: 1, name: 'KVV Zelzate', points: 42 },
      { id: '2', rank: 2, name: 'KSC Lokeren', points: 39 },
    ];

    const view = render(
      <DataTable label="League standings" columns={columns} rows={rows} getRowKey={(r) => r.id} />,
    );
    const bodyRows = Array.from(view.container.querySelectorAll('tbody tr'));
    assert.equal(bodyRows.length, 2);

    for (const [idx, tr] of bodyRows.entries()) {
      const rowHeaders = tr.querySelectorAll('th[scope="row"]');
      assert.equal(rowHeaders.length, 1);
      const th = rowHeaders[0]!;
      assert.equal(th.textContent, rows[idx]!.name);
      assert.match(th.className, /\bfont-normal\b/);
      assert.match(th.className, /\btext-left\b/);
      assert.match(th.className, /\bsticky\b/);
      assert.match(th.className, /\bleft-0\b/);
      assert.match(th.className, /\bz-10\b/);
      assert.match(th.className, /\btext-slate-100\b/);

      const dataCells = tr.querySelectorAll('td');
      assert.equal(dataCells.length, 2);
      assert.equal(dataCells[0]!.textContent, String(rows[idx]!.rank));
      assert.equal(dataCells[1]!.textContent, String(rows[idx]!.points));
    }
  });

  test('R529: MetricInfoPopover supports inline props with info icon and renders h2 headings on desktop and mobile', () => {
    const view = render(
      <MetricInfoPopover
        icon="info"
        title="Custom Shortlist"
        description="Saved players tracked across sessions."
        ariaLabel="About Custom Shortlist"
      />,
    );
    const trigger = view.getByLabelText('About Custom Shortlist');
    assert.equal(trigger.getAttribute('title'), 'About Custom Shortlist');
    fireEvent.click(trigger);

    const dialog = document.querySelector('[role="dialog"]');
    assert.ok(dialog);
    const heading = dialog.querySelector('h2');
    assert.ok(heading);
    assert.equal(heading.textContent, 'Custom Shortlist');
    assert.equal(dialog.getAttribute('aria-labelledby'), heading.id);
    assert.equal(dialog.querySelectorAll('h4').length, 0);
    assert.match(dialog.textContent ?? '', /Saved players tracked across sessions\./);
    view.unmount();

    // Mobile sheet branch also renders h2 heading
    const prevInnerWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true });
    try {
      const mobileView = render(<MetricInfoPopover metricId="cash_runway" />);
      fireEvent.click(mobileView.getByLabelText('Explain Cash Runway'));
      const sheet = document.querySelector('[role="dialog"]');
      assert.ok(sheet);
      const sheetHeading = sheet.querySelector('h2');
      assert.ok(sheetHeading);
      assert.equal(sheetHeading.textContent, 'Cash Runway');
      assert.equal(sheet.querySelectorAll('h4').length, 0);
      mobileView.unmount();
    } finally {
      Object.defineProperty(window, 'innerWidth', { value: prevInnerWidth, configurable: true });
    }
  });

  test('R436: DataTable and useViewportScrollOffset defer ResizeObserver updates via requestAnimationFrame and cancel on unmount', () => {
    interface Row {
      id: string;
      name: string;
    }
    const columns: DataTableColumn<Row>[] = [
      { id: 'name', header: 'Player', render: (row) => row.name },
    ];
    const rows: Row[] = [{ id: '1', name: 'Bukayo Saka' }];

    // 1. DataTable defers ResizeObserver measurement until animation frame flush
    const tableView = render(
      <DataTable
        bare
        label="Deferred table"
        columns={columns}
        rows={rows}
        getRowKey={(r) => r.id}
      />,
    );
    const container = tableView.container.firstElementChild as HTMLElement | null;
    const thead = tableView.container.querySelector('thead');
    assert.ok(container);
    assert.ok(thead);

    mockElementRect(thead, { top: 0, bottom: 44, height: 44 });
    harness.resizeObserver.trigger(thead);
    assert.equal(
      container.style.scrollPaddingTop,
      '',
      'ResizeObserver update must be deferred until next animation frame',
    );
    assert.equal(harness.animationFrame.pendingCount(), 1);

    // Repeated observer ticks in the same frame coalesce to one pending rAF
    harness.resizeObserver.trigger(thead);
    assert.equal(harness.animationFrame.pendingCount(), 1);

    act(() => {
      harness.animationFrame.flush();
    });
    assert.equal(container.style.scrollPaddingTop, '48px');

    // Unmount cancels any pending animation frame
    mockElementRect(thead, { top: 0, bottom: 60, height: 60 });
    harness.resizeObserver.trigger(thead);
    assert.equal(harness.animationFrame.pendingCount(), 1);
    tableView.unmount();
    assert.equal(harness.animationFrame.pendingCount(), 0);

    // 2. useViewportScrollOffset (via BulkSelectionBar) defers ResizeObserver updates and cancels on unmount
    const barView = render(
      <BulkSelectionBar selectedCount={2} onClear={() => {}} hasCompareDock={false} />,
    );
    const bar = barView.container.querySelector('[data-testid="bulk-selection-bar"]');
    assert.ok(bar);
    mockElementRect(bar, { top: 620, bottom: 700, height: 80 });
    harness.resizeObserver.trigger(bar);
    assert.equal(
      document.documentElement.style.getPropertyValue('--bottom-dock-offset'),
      '0px',
      'ResizeObserver offset update must wait for animation frame',
    );
    assert.equal(harness.animationFrame.pendingCount(), 1);

    act(() => {
      harness.animationFrame.flush();
    });
    assert.equal(document.documentElement.style.getPropertyValue('--bottom-dock-offset'), '100px');

    // Pending ResizeObserver frame is cancelled cleanly on unmount
    mockElementRect(bar, { top: 500, bottom: 580, height: 80 });
    harness.resizeObserver.trigger(bar);
    assert.equal(harness.animationFrame.pendingCount(), 1);
    barView.unmount();
    assert.equal(harness.animationFrame.pendingCount(), 0);
    assert.equal(document.documentElement.style.getPropertyValue('--bottom-dock-offset'), '0px');

    // 3. SquadDataTable defers scroll-cue ResizeObserver updates via requestAnimationFrame and cancels on unmount
    const player = makePlayer('p1', 101, 'Bukayo Saka');
    const [enrichedRow] = buildEnrichedSquadRows([player]);
    const squadView = render(
      <CurrencyProvider currencySymbol="£">
        <CompareTrayProvider>
          <SquadDataTable
            activePreset={SQUAD_VIEW_PRESETS[0]}
            activeColumns={['age', 'roles']}
            sortBy="name"
            sortDir="asc"
            handleHeaderSortClick={() => {}}
            visibleRows={[enrichedRow]}
          />
        </CompareTrayProvider>
      </CurrencyProvider>,
    );
    const scrollRegion = squadView.container.querySelector('table')
      ?.parentElement as HTMLElement | null;
    assert.ok(scrollRegion);
    Object.defineProperty(scrollRegion, 'scrollLeft', { configurable: true, value: 0 });
    Object.defineProperty(scrollRegion, 'clientWidth', { configurable: true, value: 300 });
    Object.defineProperty(scrollRegion, 'scrollWidth', { configurable: true, value: 900 });

    harness.resizeObserver.trigger(scrollRegion);
    assert.ok(
      harness.animationFrame.pendingCount() >= 1,
      'SquadDataTable ResizeObserver callback must schedule an animation frame',
    );
    assert.equal(
      squadView.container.querySelector('[data-testid="squad-table-scroll-cue"]'),
      null,
      'SquadDataTable scroll cue must not update synchronously inside ResizeObserver',
    );

    act(() => {
      harness.animationFrame.flush();
    });
    const cue = squadView.container.querySelector('[data-testid="squad-table-scroll-cue"]');
    assert.ok(cue);
    assert.match(cue.textContent ?? '', /Pinned Player · Swipe/);

    // Unmount cancels any pending frame
    Object.defineProperty(scrollRegion, 'scrollLeft', { configurable: true, value: 120 });
    harness.resizeObserver.trigger(scrollRegion);
    assert.ok(harness.animationFrame.pendingCount() >= 1);
    squadView.unmount();
    assert.equal(harness.animationFrame.pendingCount(), 0);
  });
});

describe('R380: static CSS and CommandHubApp root variable contracts', () => {
  test('src/index.css applies scroll-padding-top and scroll-padding-bottom on html using root offset variables', () => {
    const css = readRepoFile('src/index.css');
    assert.match(
      css,
      /html\s*\{[\s\S]*?scroll-padding-top:[\s\S]*?--app-header-offset[\s\S]*?--sub-header-offset[\s\S]*?scroll-padding-bottom:[\s\S]*?--bottom-dock-offset[\s\S]*?env\(safe-area-inset-bottom/,
    );
  });

  test('CommandHubApp syncs --app-header-offset onto document.documentElement with unmount cleanup', () => {
    const app = readRepoFile('src/CommandHubApp.tsx');
    assert.match(app, /document\.documentElement/);
    assert.match(app, /root\.style\.setProperty\('--app-header-offset',\s*offsetValue\)/);
    assert.match(app, /root\.style\.removeProperty\('--app-header-offset'\)/);
  });
});
