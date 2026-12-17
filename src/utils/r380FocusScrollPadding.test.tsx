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
  createComponentTestHarness,
  render,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { BulkSelectionBar } from '../components/BulkSelectionBar';
import { DataTable, type DataTableColumn } from '../components/DataTable';
import { PwaStatusBanners } from '../components/PwaStatusBanners';
import { SelectionCompareDock } from '../components/recruitment/SelectionCompareDock';
import { SquadCompareView } from '../components/squad/SquadCompareView';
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

    view.unmount();
    assert.equal(document.documentElement.style.getPropertyValue('--bottom-dock-offset'), '0px');
  });

  test('SquadCompareView publishes --sub-header-offset for its sticky VS header and zeroes on unmount', () => {
    const playerA = makePlayer('p1', 101, 'Bukayo Saka');
    const playerB = makePlayer('p2', 102, 'Martin Odegaard');

    const view = render(
      <CurrencyProvider currencySymbol="£">
        <SquadCompareView
          players={[playerA, playerB]}
          comparePlayerA={playerA}
          comparePlayerB={playerB}
          setCompareAId={() => {}}
          setCompareBId={() => {}}
        />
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
