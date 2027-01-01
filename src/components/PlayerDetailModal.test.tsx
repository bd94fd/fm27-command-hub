/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, test } from 'node:test';
import React from 'react';
import {
  act,
  createComponentTestHarness,
  fireEvent,
  render,
  screen,
  waitFor,
  type ComponentTestHarness,
} from '../test/domTestHarness';
import { makeComponentPlayer, makeComponentSquad } from '../test/componentFixtures';
import type { PlayerRecord, ShortlistRecord } from '../types/fm27';
import { CompareTrayProvider } from '../context/CompareTrayContext';
import { CurrencyProvider } from '../context/CurrencyContext';
import { WorkspaceSessionProvider } from '../context/WorkspaceSessionContext';
import { analyzePlayerCard } from '../utils/playerCardAnalysis';
import { ROLE_WEIGHT_PROFILES_STORAGE_KEY } from '../utils/roleWeightProfilesSchema';
import { injectLazyModuleFault, resetLazyModuleFaults } from '../utils/lazyModuleCache';
import { initTelemetry, resetTelemetryStateForTests } from '../utils/telemetry';
import { resetUsageSignalStateForTests } from '../utils/usageSignals';
import { PlayerDetailModal } from './PlayerDetailModal';

function renderWithProviders(ui: React.ReactElement) {
  return render(<CompareTrayProvider>{ui}</CompareTrayProvider>);
}

describe('PlayerDetailModal interactive component tests', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness({ width: 1280, height: 800 });
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('returns null when player is null', () => {
    const { container } = renderWithProviders(
      <PlayerDetailModal
        player={null}
        shortlists={[]}
        onClose={() => {}}
        onAddRecruitment={() => {}}
        onAddToShortlist={() => {}}
      />,
    );
    assert.equal(container.innerHTML, '');
  });

  test('renders overview, attaches ResizeObserver, switches tabs via click and keyboard, and updates role selectors', async () => {
    const squad = makeComponentSquad();
    const striker = squad.find((p) => p.id === 'st-1') ?? makeComponentPlayer();

    const { unmount } = renderWithProviders(
      <PlayerDetailModal
        player={striker}
        squadPlayers={squad}
        shortlists={[]}
        isManagedClubPlayer
        onClose={() => {}}
        onAddRecruitment={() => {}}
        onAddToShortlist={() => {}}
      />,
    );

    // Modal opens and attaches ResizeObserver to tab strip
    assert.ok(screen.getByRole('dialog', { name: `Player profile for ${striker.name}` }));
    assert.ok(harness.resizeObserver.observed.length > 0);
    act(() => {
      harness.resizeObserver.trigger();
    });

    // Overview tab is active by default
    const overviewTab = screen.getByRole('tab', { name: /Overview/i });
    const attributesTab = screen.getByRole('tab', { name: /Attributes|Attrs/i });
    const rolesTab = screen.getByRole('tab', { name: /Roles/i });
    const contractTab = screen.getByRole('tab', { name: /Contract/i });
    assert.equal(overviewTab.getAttribute('aria-selected'), 'true');

    // Keyboard roving navigation moves to Attributes tab and loads lazy AttributesTab
    fireEvent.keyDown(overviewTab, { key: 'ArrowRight' });
    assert.equal(attributesTab.getAttribute('aria-selected'), 'true');

    // Wait for lazy AttributesTab to mount and verify IP/OOP role select controls work
    const selects = await waitFor(() => {
      const found = harness.document.querySelectorAll('select');
      assert.ok(found.length >= 2);
      return found;
    });
    const ipSelect = selects[0] as HTMLSelectElement;
    if (ipSelect.options.length > 1) {
      const nextRole = ipSelect.options[1].value;
      fireEvent.change(ipSelect, { target: { value: nextRole } });
      assert.equal(ipSelect.value, nextRole);
    }

    // Clicking Roles & Pitch and Stats & Contract switches tabs cleanly
    fireEvent.click(rolesTab);
    assert.equal(rolesTab.getAttribute('aria-selected'), 'true');
    await waitFor(() => {
      assert.ok(screen.getByRole('tabpanel'));
      assert.ok(screen.getByText('FM27 Positional Familiarity Map'));
    });

    fireEvent.click(contractTab);
    assert.equal(contractTab.getAttribute('aria-selected'), 'true');

    // Unmount disconnects ResizeObserver cleanly
    unmount();
    assert.ok(harness.resizeObserver.disconnectCount >= 1);
  });

  test('handles shortlist add, target tracking, recruitment case, and close callbacks', () => {
    const player = makeComponentPlayer({ id: 'target-1', name: 'Lucas De Bruyn' });
    const shortlists: ShortlistRecord[] = [
      {
        id: 'sl-1',
        name: 'Summer Strikers',
        description: 'Primary striker targets',
        createdAt: '2027-03-01',
        playerIds: [],
      },
      {
        id: 'sl-2',
        name: 'Loan Targets',
        description: 'Short-term loan cover',
        createdAt: '2027-03-02',
        playerIds: [],
      },
    ];
    const addedShortlistCalls: Array<{ shortlistId: string; playerId: string }> = [];
    const trackedPlayers: PlayerRecord[] = [];
    const recruitmentCases: PlayerRecord[] = [];
    let closeCalls = 0;

    const { rerender } = renderWithProviders(
      <PlayerDetailModal
        player={player}
        squadPlayers={[player]}
        shortlists={shortlists}
        isManagedClubPlayer={false}
        isTracked={false}
        onClose={() => {
          closeCalls += 1;
        }}
        onAddRecruitment={(p) => {
          recruitmentCases.push(p);
        }}
        onToggleTrack={(p) => {
          trackedPlayers.push(p);
        }}
        onAddToShortlist={(shortlistId, playerId) => {
          addedShortlistCalls.push({ shortlistId, playerId });
        }}
      />,
    );

    // Persistent sr-only polite live region starts empty and announces shortlist confirmation
    const shortlistStatus = screen.getByTestId('player-shortlist-status');
    assert.equal(shortlistStatus.getAttribute('role'), 'status');
    assert.equal(shortlistStatus.getAttribute('aria-live'), 'polite');
    assert.equal(shortlistStatus.getAttribute('aria-atomic'), 'true');
    assert.ok(shortlistStatus.className.includes('sr-only'));
    assert.equal(shortlistStatus.textContent, '');

    // Click shortlist add button (PlayerQuickActionBar renders in both desktop/mobile slots, pick first)
    const addShortlistBtns = screen.getAllByRole('button', { name: /Shortlist/i });
    fireEvent.click(addShortlistBtns[0]);
    assert.deepEqual(addedShortlistCalls, [{ shortlistId: 'sl-1', playerId: 'target-1' }]);
    assert.equal(shortlistStatus.textContent, 'Added to shortlist');

    // Track target button invokes onToggleTrack when provided
    const trackBtns = screen.getAllByRole('button', { name: /Track/i });
    fireEvent.click(trackBtns[0]);
    assert.equal(trackedPlayers.length, 1);
    assert.equal(trackedPlayers[0].id, 'target-1');

    // When onToggleTrack is omitted, the same action button falls back to onAddRecruitment
    rerender(
      <CompareTrayProvider>
        <PlayerDetailModal
          player={player}
          squadPlayers={[player]}
          shortlists={shortlists}
          isManagedClubPlayer={false}
          isTracked={false}
          onClose={() => {
            closeCalls += 1;
          }}
          onAddRecruitment={(p) => {
            recruitmentCases.push(p);
          }}
          onAddToShortlist={(shortlistId, playerId) => {
            addedShortlistCalls.push({ shortlistId, playerId });
          }}
        />
      </CompareTrayProvider>,
    );
    const recruitBtns = screen.getAllByRole('button', { name: /Track/i });
    fireEvent.click(recruitBtns[0]);
    assert.equal(recruitmentCases.length, 1);
    assert.equal(recruitmentCases[0].id, 'target-1');

    // Close modal button
    fireEvent.click(screen.getByRole('button', { name: 'Close player modal' }));
    assert.equal(closeCalls, 1);
  });

  test('R325/R472: renders compact two-row mobile header, scrollable 5-tab strip, Durability badge in sublabel, KpiTile title tooltips, and 44px mobile controls', () => {
    harness.cleanup();
    harness = createComponentTestHarness({ width: 390, height: 844 });

    const squad = makeComponentSquad();
    const defender = squad.find((p) => p.position.includes('D')) ?? squad[0];

    renderWithProviders(
      <PlayerDetailModal
        player={defender}
        squadPlayers={squad}
        shortlists={[]}
        isManagedClubPlayer
        onSelectPlayer={() => {}}
        onClose={() => {}}
        onAddRecruitment={() => {}}
        onAddToShortlist={() => {}}
      />,
    );

    // Horizontally scrollable mobile tab strip with 44px shrink-0 tab buttons (R472)
    const tablist = screen.getByRole('tablist', { name: 'Player profile sections' });
    assert.ok(
      tablist.className.includes('overflow-x-auto') && tablist.className.includes('flex'),
      'Expected mobile tab strip to use horizontally scrollable flex layout',
    );
    assert.ok(
      !tablist.className.includes('grid-cols-5'),
      'Expected mobile tab strip not to force grid-cols-5 clipping',
    );
    const tabs = screen.getAllByRole('tab');
    assert.equal(tabs.length, 5);
    for (const tab of tabs) {
      assert.ok(
        tab.className.includes('min-h-[44px]') && tab.className.includes('shrink-0'),
        'Expected each tab to enforce min-h-[44px] and shrink-0',
      );
    }

    // KpiTile exposes native title attribute on plain string labels including Durability
    const durabilityLabel = screen.getByTitle('Durability');
    assert.equal(durabilityLabel.textContent, 'Durability');
    assert.ok(screen.getByTitle('Season Rating'));
    assert.ok(screen.getByTitle('Club DNA Fit'));
    assert.ok(screen.getByTitle('Dual-Phase Fit'));

    // MetricInfoPopover triggers enforce 44x44px touch targets on mobile
    for (const label of [
      'Explain Club DNA Fit %',
      'Explain Role Fit % vs Star Rating',
      'Explain Durability',
    ]) {
      const btns = screen.getAllByRole('button', { name: label });
      assert.ok(btns.length >= 1, `Expected at least one ${label} button`);
      for (const btn of btns) {
        assert.ok(
          btn.className.includes('min-h-[44px]') && btn.className.includes('min-w-[44px]'),
          `Expected ${label} to enforce min-h-[44px] min-w-[44px]`,
        );
      }
    }

    // Durability tier badge sits beside Stamina / Nat Fit in the sublabel row
    const staminaSublabel = screen.getByTitle('Stamina / Nat Fit');
    assert.ok(staminaSublabel.parentElement);
    assert.match(
      staminaSublabel.parentElement.textContent ?? '',
      /Stamina \/ Nat Fit.*(?:Ironman|Reliable|Manage Load|Fragile|Unrated)/,
    );

    // MetaRatingBadge trigger enforces 44px height on mobile
    const metaBtn = screen.getByRole('button', { name: /Meta \d+\.\d+/i });
    assert.ok(
      metaBtn.className.includes('min-h-[44px]'),
      'Expected MetaRatingBadge mobile trigger to enforce min-h-[44px]',
    );

    // Overflow "+N more" trigger remains accessible with 44px target
    const moreBtn = screen.getByRole('button', { name: /Show \d+ more status/i });
    assert.ok(moreBtn.className.includes('min-h-[44px]'));
  });

  test('R393: AttributesTab highlights exact attributes for specialized roles instead of falling back to base roles', async () => {
    const gk = makeComponentPlayer({
      id: 'gk-bpg',
      name: 'Bart Verbruggen',
      position: 'GK',
      positionRatings: { GK: 20 },
      ipRole: 'Ball-Playing Goalkeeper',
      oopRole: 'Line-Holding Keeper',
      attributes: {
        ...makeComponentPlayer().attributes,
        passing: 15,
        firstTouch: 14,
        decisions: 15,
        composure: 14,
        kicking: 15,
        throwing: 14,
        vision: 13,
        technique: 13,
        reflexes: 16,
        handling: 15,
      },
    });

    renderWithProviders(
      <PlayerDetailModal
        player={gk}
        squadPlayers={[gk]}
        shortlists={[]}
        isManagedClubPlayer
        onClose={() => {}}
        onAddRecruitment={() => {}}
        onAddToShortlist={() => {}}
      />,
    );

    const attributesTab = screen.getByRole('tab', { name: /Attributes|Attrs/i });
    fireEvent.click(attributesTab);

    const selects = await waitFor(() => {
      const found = harness.document.querySelectorAll('select');
      assert.ok(found.length >= 2);
      return found;
    });

    const ipSelect = selects[0] as HTMLSelectElement;
    fireEvent.change(ipSelect, { target: { value: 'Ball-Playing Goalkeeper' } });
    assert.equal(ipSelect.value, 'Ball-Playing Goalkeeper');

    const findAttrRow = (label: string): HTMLElement => {
      const match = Array.from(harness.document.querySelectorAll('span')).find(
        (el) => el.textContent?.trim() === label,
      );
      assert.ok(match?.parentElement, `Expected attribute row for "${label}"`);
      return match.parentElement;
    };

    // Ball-Playing Goalkeeper has Passing as primary (Key) and Vision as secondary (Preferable),
    // whereas base Goalkeeper has Throwing as primary and does NOT highlight Vision.
    const passingRow = findAttrRow('Passing');
    assert.ok(
      passingRow.querySelector('[title="Key role attribute"]'),
      'Ball-Playing Goalkeeper must highlight Passing as a Key role attribute',
    );
    const visionRow = findAttrRow('Vision');
    assert.ok(
      visionRow.querySelector('[title="Preferable role attribute"]'),
      'Ball-Playing Goalkeeper must highlight Vision as a Preferable role attribute',
    );
    const throwingRow = findAttrRow('Throwing');
    assert.equal(
      throwingRow.querySelector('[title="Key role attribute"]'),
      null,
      'Ball-Playing Goalkeeper must not inherit base Goalkeeper Throwing highlight',
    );
  });

  test('R419: renders clean AMR position badge, single-column RoleFitExplainability with title tooltips, and compact desktop switcher', () => {
    const squad = makeComponentSquad();
    const saka = makeComponentPlayer({
      id: 'am-r-saka',
      number: 1,
      name: 'Bukayo Saka',
      position: 'AM (R)',
      positionRatings: { AMR: 20, AML: 15 },
    });
    const allPlayers = [saka, ...squad];
    let selectedId = saka.id;

    renderWithProviders(
      <PlayerDetailModal
        player={saka}
        squadPlayers={allPlayers}
        shortlists={[]}
        isManagedClubPlayer
        onSelectPlayer={(next) => {
          selectedId = next.id;
        }}
        onClose={() => {}}
        onAddRecruitment={() => {}}
        onAddToShortlist={() => {}}
      />,
    );

    // Avatar badge displays clean "AMR" instead of truncated "AM ("
    const avatarBadge = screen.getByTitle('Primary Position: AMR');
    assert.equal(avatarBadge.textContent?.trim(), 'AMR');
    assert.ok(!avatarBadge.textContent?.includes('('));

    // RoleFitExplainability renders single-column grid-cols-1 with native title tooltips on every attribute label
    const whyHeadings = screen.getAllByText('Why this score');
    assert.ok(whyHeadings.length >= 1);
    for (const heading of whyHeadings) {
      const card = heading.parentElement;
      assert.ok(card);
      const grid = card.querySelector('.grid');
      assert.ok(grid);
      assert.ok(grid.className.includes('grid-cols-1'));
      assert.ok(
        !grid.className.includes('sm:grid-cols-2'),
        'RoleFitExplainability must not use a 2-column sub-grid on desktop',
      );
      const labelSpans = grid.querySelectorAll('span.truncate');
      assert.ok(labelSpans.length > 0);
      for (const span of labelSpans) {
        const title = span.getAttribute('title');
        assert.ok(
          title && title.trim().length > 0,
          `Expected non-empty title tooltip on attribute label "${span.textContent}"`,
        );
        assert.equal(title, span.textContent?.trim());
      }
    }

    // Compact desktop switcher shows 1/N and switches to next player
    const nextButtons = screen.getAllByRole('button', { name: 'Next player' });
    assert.ok(nextButtons.length >= 2, 'Expected both mobile and compact desktop Next buttons');
    fireEvent.click(nextButtons[nextButtons.length - 1]);
    assert.equal(selectedId, allPlayers[1].id);
  });

  test('R594: wraps header metadata on desktop and sets plain-text title tooltip with expiry and market value', () => {
    const martinelli = makeComponentPlayer({
      id: 'martinelli',
      name: 'Gabriel Martinelli',
      position: 'AM (L), ST (C)',
      age: 25,
      nation: 'Brazil',
      preferredFoot: 'Right',
      heightCm: 178,
      personality: 'Driven',
      wagePw: 180_000,
      expires: '2028-06-30',
      marketValue: 72_000_000,
    });

    renderWithProviders(
      <PlayerDetailModal
        player={martinelli}
        squadPlayers={[martinelli]}
        shortlists={[]}
        isManagedClubPlayer
        onClose={() => {}}
        onAddRecruitment={() => {}}
        onAddToShortlist={() => {}}
      />,
    );

    const metadataEl = screen.getByTitle(/Age 25 · Brazil · Right Foot/);
    assert.ok(metadataEl.className.includes('sm:whitespace-normal'));
    assert.ok(metadataEl.textContent?.includes('exp 2028-06-30'));
    assert.ok(metadataEl.textContent?.includes('£72M') || metadataEl.textContent?.includes('72'));
    const title = metadataEl.getAttribute('title') ?? '';
    assert.ok(title.includes('178 cm'));
    assert.ok(title.includes('Driven'));
    assert.ok(title.includes('(exp 2028-06-30)'));
    assert.ok(title.includes('£72M') || title.includes('72'));
  });

  test('R757: forwards active currencySymbol and isDemoMode when exporting a player card PNG', async () => {
    const player = makeComponentPlayer({
      id: 'demo-eur-1',
      name: 'René Vanden Borre',
      wagePw: 18_500,
    });

    const drawnText: string[] = [];
    const downloads: string[] = [];
    const originalCreateElement = harness.document.createElement.bind(harness.document);
    harness.document.createElement = ((tag: string, options?: ElementCreationOptions) => {
      if (tag === 'canvas') {
        const ctx = new Proxy(
          {},
          {
            get(_t, prop: string) {
              if (prop === 'createLinearGradient') {
                return () => ({ addColorStop: () => undefined });
              }
              if (prop === 'fillText') {
                return (text: string) => {
                  drawnText.push(text);
                };
              }
              return () => undefined;
            },
            set() {
              return true;
            },
          },
        );
        return {
          width: 0,
          height: 0,
          getContext: () => ctx,
          toDataURL: () => 'data:image/png;base64,test',
        } as unknown as HTMLCanvasElement;
      }
      const el = originalCreateElement(tag, options);
      if (tag === 'a') {
        const anchor = el as HTMLAnchorElement;
        anchor.click = () => {
          downloads.push(anchor.download);
        };
      }
      return el;
    }) as typeof harness.document.createElement;

    try {
      render(
        <CurrencyProvider currencySymbol="€">
          <CompareTrayProvider>
            <PlayerDetailModal
              player={player}
              squadPlayers={[player]}
              shortlists={[]}
              isManagedClubPlayer
              isDemoMode
              onClose={() => {}}
              onAddRecruitment={() => {}}
              onAddToShortlist={() => {}}
            />
          </CompareTrayProvider>
        </CurrencyProvider>,
      );

      const exportButtons = screen.getAllByRole('button', { name: /Export PNG/i });
      assert.ok(exportButtons.length >= 1);
      fireEvent.click(exportButtons[0]);

      await waitFor(() => {
        assert.equal(downloads.length, 1);
      });

      assert.equal(downloads[0], 'fm27-demo-ren-vanden-borre-card.png');
      assert.ok(
        drawnText.includes('FM27 COMMAND HUB · DEMO SAMPLE CLUB · DUAL-PHASE PLAYER CARD'),
        'Expected Demo Mode title on exported card',
      );
      assert.ok(
        drawnText.some((line) => line.includes('€18.5K/w') && !line.includes('£')),
        'Expected active EUR wage formatting on exported card',
      );
      assert.ok(
        drawnText.some((line) => /Demo (Sample Club|Mode)/i.test(line)),
        'Expected Demo Mode badge/footer line on exported card',
      );
    } finally {
      harness.document.createElement = originalCreateElement;
    }
  });

  test('R782: selects the same custom-weighted default roles as analyzePlayerCard when no saved natural role is set', async () => {
    const customWeights = {
      'in::Deep-Lying Forward': {
        jumpingReach: 5,
        strength: 5,
        heading: 5,
        balance: 5,
        bravery: 5,
        passing: 0,
        vision: 0,
        technique: 0,
        firstTouch: 0,
        decisions: 0,
        offTheBall: 0,
        teamwork: 0,
        composure: 0,
        dribbling: 0,
        finishing: 0,
      },
      'out::Splitting Outlet Centre Forward': {
        workRate: 5,
        stamina: 5,
        aggression: 5,
        jumpingReach: 5,
        strength: 5,
        teamwork: 0,
        tackling: 0,
        pace: 0,
        acceleration: 0,
        anticipation: 0,
        decisions: 0,
        bravery: 0,
        positioning: 0,
        concentration: 0,
        offTheBall: 0,
        firstTouch: 0,
        dribbling: 0,
      },
    };
    harness.window.localStorage.setItem(
      ROLE_WEIGHT_PROFILES_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        clubs: {
          general: {
            activeProfileId: 'custom-r782',
            profiles: [
              {
                id: 'custom-r782',
                name: 'R782 Custom',
                updatedAt: '2026-12-24T00:00:00.000Z',
                roles: customWeights,
              },
            ],
          },
        },
      }),
    );

    const player = makeComponentPlayer({
      id: 'r782-modal-st',
      name: 'Bram De Groot',
      position: 'ST (C)',
      positionRatings: { ST: 20 },
      ipRole: '',
      oopRole: '',
      attributes: {
        finishing: 18,
        pace: 17,
        acceleration: 17,
        offTheBall: 17,
        composure: 16,
        dribbling: 15,
        firstTouch: 14,
        jumpingReach: 20,
        strength: 20,
        heading: 20,
        balance: 19,
        bravery: 19,
        passing: 10,
        vision: 10,
        technique: 11,
        workRate: 20,
        stamina: 20,
        aggression: 20,
        teamwork: 19,
        tackling: 16,
        anticipation: 14,
        decisions: 13,
      },
    });

    const expectedAnalysis = analyzePlayerCard(
      player,
      [player],
      null,
      undefined,
      undefined,
      null,
      customWeights,
    );
    assert.equal(expectedAnalysis.bestIpRole?.role.name, 'Deep-Lying Forward');
    assert.equal(expectedAnalysis.bestOopRole?.role.name, 'Splitting Outlet Centre Forward');

    render(
      <WorkspaceSessionProvider
        isDemoMode={false}
        clubKey="general"
        sessionResetNonce={0}
        storage={harness.window.localStorage}
      >
        <CompareTrayProvider>
          <PlayerDetailModal
            player={player}
            squadPlayers={[player]}
            shortlists={[]}
            isManagedClubPlayer
            onClose={() => {}}
            onAddRecruitment={() => {}}
            onAddToShortlist={() => {}}
          />
        </CompareTrayProvider>
      </WorkspaceSessionProvider>,
    );

    assert.ok(
      screen.getAllByText(/Deep-Lying Forward/i).length >= 1,
      'Expected modal to select custom-weighted Deep-Lying Forward default IP role',
    );
    assert.ok(
      screen.getAllByText(/Splitting Outlet Centre Forward/i).length >= 1,
      'Expected modal to select custom-weighted Splitting Outlet Centre Forward default OOP role',
    );

    // Switch to Attributes tab and verify naturalDefaults drives the active IP/OOP role pickers
    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: /Attributes/i }));
    });
    await waitFor(() => {
      const selects = harness.document.querySelectorAll('select');
      const selectedValues = Array.from(selects).map((el) => (el as HTMLSelectElement).value);
      assert.ok(
        selectedValues.includes('Deep-Lying Forward'),
        `Expected Attributes IP role picker to default to Deep-Lying Forward, got ${JSON.stringify(selectedValues)}`,
      );
      assert.ok(
        selectedValues.includes('Splitting Outlet Centre Forward'),
        `Expected Attributes OOP role picker to default to Splitting Outlet Centre Forward, got ${JSON.stringify(selectedValues)}`,
      );
    });
  });

  test('R874: meets 44px mobile touch target in EngineTab, uses wrapping auto-fit pillar filter in AttributesTab, and wraps Overview/Contract StatusBadges', async () => {
    const squad = makeComponentSquad();
    const baseStriker = squad.find((p) => p.id === 'st-1') ?? makeComponentPlayer();
    const striker: PlayerRecord = {
      ...baseStriker,
      individualTrainingIntensity: 'double',
      contractDetails: {
        promisedPlayingTime: 'Important Player',
        releaseClauses: [],
        optionalExtensionYears: 0,
        bonuses: {},
        loanWageContributionPct: null,
        otherClauses: [
          {
            category: 'wage_rise',
            label: 'Yearly Wage Rise',
            percentage: 10,
          },
        ],
      },
    };

    renderWithProviders(
      <PlayerDetailModal
        player={striker}
        squadPlayers={squad}
        shortlists={[]}
        isManagedClubPlayer
        onClose={() => {}}
        onAddRecruitment={() => {}}
        onAddToShortlist={() => {}}
      />,
    );

    // 1. Overview tab: Live Plan and Squad Depth StatusBadges wrap cleanly
    const livePlanBadge = screen.getByText(/Live Plan:/i).closest('span');
    assert.ok(livePlanBadge, 'Expected Live Plan StatusBadge on Overview tab');
    assert.match(livePlanBadge.className, /\bwhitespace-normal\b/);
    assert.doesNotMatch(livePlanBadge.className, /\bwhitespace-nowrap\b/);

    // 2. Attributes tab: mobile pillar filter uses rem-based auto-fit wrapping grid (not fixed grid-cols-4)
    fireEvent.click(screen.getByRole('tab', { name: /Attributes|Attrs/i }));
    const allFilterBtn = await waitFor(() => screen.getByRole('button', { name: 'All' }));
    const pillarFilterGrid = allFilterBtn.parentElement;
    assert.ok(pillarFilterGrid, 'Expected pillar filter grid container');
    assert.match(
      pillarFilterGrid.className,
      /grid-cols-\[repeat\(auto-fit,minmax\(5\.5rem,1fr\)\)\]/,
    );
    assert.doesNotMatch(pillarFilterGrid.className, /\bgrid-cols-4\b/);

    // 3. Engine & Output tab: mobile disclosure button meets 44px touch target floor
    fireEvent.click(screen.getByRole('tab', { name: /Engine|Output/i }));
    const moreVisualsBtn = await waitFor(() =>
      screen.getByRole('button', { name: /More visuals & teammate radar/i }),
    );
    const btnTokens = moreVisualsBtn.className.split(/\s+/);
    assert.ok(btnTokens.includes('min-h-[44px]'));
    assert.ok(btnTokens.includes('sm:hidden'));

    // 4. Contract tab: promised playing time and contract clause StatusBadges wrap cleanly
    fireEvent.click(screen.getByRole('tab', { name: /Contract/i }));
    const promisedBadge = await waitFor(() => screen.getByText(/Promised: Important Player/i));
    assert.match(promisedBadge.className, /\bwhitespace-normal\b/);
    assert.doesNotMatch(promisedBadge.className, /\bwhitespace-nowrap\b/);

    const clauseBadge = screen
      .getAllByText(/Yearly Wage Rise/i)
      .find((el: HTMLElement) => el.tagName === 'SPAN');
    assert.ok(clauseBadge, 'Expected Yearly Wage Rise StatusBadge span');
    assert.match(clauseBadge.className, /\bwhitespace-normal\b/);
    assert.doesNotMatch(clauseBadge.className, /\bwhitespace-nowrap\b/);
  });

  test('keeps mobile player heading visible with break-words and renders compact mobile switcher bar without duplicating name', () => {
    const squad = makeComponentSquad();
    const player = squad[0]!;

    renderWithProviders(
      <PlayerDetailModal
        player={player}
        squadPlayers={squad}
        shortlists={[]}
        isManagedClubPlayer
        onClose={() => {}}
        onSelectPlayer={() => {}}
        onAddRecruitment={() => {}}
        onAddToShortlist={() => {}}
      />,
    );

    const heading = screen.getByRole('heading', { level: 2, name: player.name });
    const headingTokens = heading.className.split(/\s+/);
    assert.ok(!headingTokens.includes('sr-only'), 'Player heading must stay visible on mobile');
    assert.ok(
      !headingTokens.includes('short-viewport:sr-only'),
      'Player heading must stay visible on short viewports',
    );
    assert.ok(headingTokens.includes('break-words'), 'Player heading must wrap long names cleanly');

    // Mobile switcher bar renders compact 1/N counter without duplicating visible player name
    const switcherCounters = screen.getAllByText(`1/${squad.length}`);
    assert.ok(switcherCounters.length >= 1, 'Expected compact switcher counter');
    const mobileSwitcherWrap = harness.document.querySelector(
      '.sm\\:hidden.short-viewport\\:block',
    );
    assert.ok(mobileSwitcherWrap, 'Expected mobile switcher wrapper');
    const mobileTrigger = mobileSwitcherWrap.querySelector('button[aria-expanded]');
    assert.ok(mobileTrigger, 'Expected compact switcher trigger button');
    assert.match(
      mobileTrigger.getAttribute('title') ?? '',
      new RegExp(`Switch player \\(${player.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\)`),
    );
  });

  test('emits report_exported and report_export_failed for player_card PNG exports with zero PII and opt-out compliance', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../utils/telemetry');
    const { resetUsageSignalStateForTests, setUsageSignalsEnabled } =
      await import('../utils/usageSignals');

    const capturedEvents: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    const capturedExceptions: Array<{ error: unknown; context?: unknown }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();
    setUsageSignalsEnabled(true);

    const player = makeComponentPlayer({
      id: 'telemetry-card-1',
      name: 'René Vanden Borre',
      wagePw: 18_500,
    });

    let canvasShouldFail = false;
    const originalCreateElement = harness.document.createElement.bind(harness.document);
    harness.document.createElement = ((tag: string, options?: ElementCreationOptions) => {
      if (tag === 'canvas') {
        if (canvasShouldFail) {
          return {
            width: 0,
            height: 0,
            getContext: () => null,
            toDataURL: () => '',
          } as unknown as HTMLCanvasElement;
        }
        const ctx = new Proxy(
          {},
          {
            get(_t, prop: string) {
              if (prop === 'createLinearGradient') {
                return () => ({ addColorStop: () => undefined });
              }
              return () => undefined;
            },
            set() {
              return true;
            },
          },
        );
        return {
          width: 0,
          height: 0,
          getContext: () => ctx,
          toDataURL: () => 'data:image/png;base64,test',
        } as unknown as HTMLCanvasElement;
      }
      const el = originalCreateElement(tag, options);
      if (tag === 'a') {
        (el as HTMLAnchorElement).click = () => {};
      }
      return el;
    }) as typeof harness.document.createElement;

    try {
      await initTelemetry(
        { posthogKey: 'phc_player_card_export_test', sentryDsn: 'https://key@sentry.io/42' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              capturedEvents.push({ event, properties });
            },
          }),
          loadSentry: async () => ({
            init: () => {},
            captureException: (error, context) => {
              capturedExceptions.push({ error, context });
            },
          }),
        },
      );

      renderWithProviders(
        <PlayerDetailModal
          player={player}
          squadPlayers={[player]}
          shortlists={[]}
          isManagedClubPlayer
          onClose={() => {}}
          onAddRecruitment={() => {}}
          onAddToShortlist={() => {}}
        />,
      );

      const exportEvents = () =>
        capturedEvents.filter(
          (e) => e.event === 'report_exported' || e.event === 'report_export_failed',
        );

      const exportBtn = screen.getAllByRole('button', { name: /Export PNG/i })[0]!;

      // 1. Success emits report_exported
      fireEvent.click(exportBtn);
      await waitFor(() => {
        assert.equal(exportEvents().length, 1);
      });
      assert.equal(exportEvents()[0].event, 'report_exported');
      assert.equal(exportEvents()[0].properties?.report_kind, 'player_card');
      assert.equal(exportEvents()[0].properties?.format, 'png');

      // 2. Render failure emits report_export_failed + Sentry exception
      canvasShouldFail = true;
      fireEvent.click(exportBtn);
      await waitFor(() => {
        assert.equal(exportEvents().length, 2);
      });
      assert.equal(exportEvents()[1].event, 'report_export_failed');
      assert.equal(exportEvents()[1].properties?.report_kind, 'player_card');
      assert.equal(exportEvents()[1].properties?.format, 'png');
      assert.equal(exportEvents()[1].properties?.stage, 'render');
      assert.equal(capturedExceptions.length, 1);

      // 3. Zero PII in events or Sentry context
      assert.doesNotMatch(
        JSON.stringify({ capturedEvents, capturedExceptions }),
        /René Vanden Borre|Vanden Borre/i,
      );

      // 4. Opt-out suppresses both PostHog and Sentry
      setUsageSignalsEnabled(false);
      fireEvent.click(exportBtn);
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(exportEvents().length, 2);
      assert.equal(capturedExceptions.length, 1);
    } finally {
      harness.document.createElement = originalCreateElement;
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('emits player_detail_tab_changed on user tab switch and suppresses initial mount, repeated click, and player-switch reset', async () => {
    const { initTelemetry, resetTelemetryStateForTests } = await import('../utils/telemetry');
    const { resetUsageSignalStateForTests } = await import('../utils/usageSignals');
    const capturedEvents: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    resetTelemetryStateForTests();
    resetUsageSignalStateForTests();

    try {
      await initTelemetry(
        { posthogKey: 'phc_player_detail_tabs' },
        {
          loadPostHog: async () => ({
            init: () => {},
            capture: (event, properties) => {
              capturedEvents.push({ event, properties });
            },
          }),
        },
      );

      const squad = makeComponentSquad();
      const firstPlayer = squad[0]!;
      const secondPlayer =
        squad[1] ?? makeComponentPlayer({ id: 'st-2', uid: 222, name: 'Tom Claes' });

      const { rerender } = renderWithProviders(
        <PlayerDetailModal
          player={firstPlayer}
          squadPlayers={squad}
          shortlists={[]}
          isManagedClubPlayer
          onClose={() => {}}
          onAddRecruitment={() => {}}
          onAddToShortlist={() => {}}
        />,
      );

      const tabEvents = () => capturedEvents.filter((e) => e.event === 'player_detail_tab_changed');

      // Zero tab-change events on initial mount
      assert.equal(tabEvents().length, 0);

      // Clicking already-active overview tab is a no-op
      const overviewTab = screen.getByRole('tab', { name: /Overview/i });
      fireEvent.click(overviewTab);
      assert.equal(tabEvents().length, 0);

      // Switching to Attributes emits player_detail_tab_changed
      const attributesTab = screen.getByRole('tab', { name: /Attributes|Attrs/i });
      fireEvent.click(attributesTab);
      assert.equal(tabEvents().length, 1);
      assert.equal(tabEvents()[0]?.event, 'player_detail_tab_changed');
      assert.equal(tabEvents()[0]?.properties?.tab, 'attributes');

      // Clicking Attributes again is a no-op
      fireEvent.click(attributesTab);
      assert.equal(tabEvents().length, 1);

      // Switching to Contract emits player_detail_tab_changed
      const contractTab = screen.getByRole('tab', { name: /Contract/i });
      fireEvent.click(contractTab);
      assert.equal(tabEvents().length, 2);
      assert.equal(tabEvents()[1]?.properties?.tab, 'contract');

      // Closing and reopening on a different player resets to Overview WITHOUT emitting player_detail_tab_changed
      rerender(
        <CompareTrayProvider>
          <PlayerDetailModal
            player={null}
            squadPlayers={squad}
            shortlists={[]}
            isManagedClubPlayer
            onClose={() => {}}
            onAddRecruitment={() => {}}
            onAddToShortlist={() => {}}
          />
        </CompareTrayProvider>,
      );
      rerender(
        <CompareTrayProvider>
          <PlayerDetailModal
            player={secondPlayer}
            squadPlayers={squad}
            shortlists={[]}
            isManagedClubPlayer
            onClose={() => {}}
            onAddRecruitment={() => {}}
            onAddToShortlist={() => {}}
          />
        </CompareTrayProvider>,
      );
      assert.equal(
        screen.getByRole('tab', { name: /Overview/i }).getAttribute('aria-selected'),
        'true',
      );
      assert.equal(tabEvents().length, 2);

      // Zero player names/IDs in payload
      assert.doesNotMatch(
        JSON.stringify(capturedEvents),
        new RegExp(`${firstPlayer.name}|${secondPlayer.name}`, 'i'),
      );
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });

  test('enables wrapping on KpiTile, EngineTab, RolesTab, and OverviewTab header rows and StatusBadges', async () => {
    harness.cleanup();
    harness = createComponentTestHarness({ width: 320, height: 568 });

    const squad = makeComponentSquad();
    const gk =
      squad.find((p) => p.position === 'GK') ??
      makeComponentPlayer({ id: 'gk-1', uid: 199, name: 'David Raya', position: 'GK' });
    const analysis = analyzePlayerCard(gk, squad);

    renderWithProviders(
      <PlayerDetailModal
        player={gk}
        squadPlayers={squad}
        shortlists={[]}
        isManagedClubPlayer
        onClose={() => {}}
        onAddRecruitment={() => {}}
        onAddToShortlist={() => {}}
      />,
    );

    // OverviewTab: five card header rows use flex-wrap, labels have min-w-0, and StatusBadges wrap
    const overviewHeaders = [
      'Best In-Possession (IP) Role',
      'Best Out-of-Possession (OOP) Role',
      'Durability & Workload',
      'Development & Training',
      'Club DNA Fit',
    ];
    for (const labelText of overviewHeaders) {
      const labelEl = screen.getAllByText(labelText).find((el: HTMLElement) => {
        const guard = el.className.includes('min-w-0') ? el : el.closest('.type-label');
        return Boolean(guard?.parentElement?.querySelector('span.inline-flex.rounded-md.border'));
      });
      assert.ok(labelEl, `Expected card header label "${labelText}"`);
      const labelGuard = labelEl.className.includes('min-w-0')
        ? labelEl
        : labelEl.closest('.type-label');
      assert.ok(
        labelGuard?.className.includes('min-w-0'),
        `Expected "${labelText}" label container to include min-w-0`,
      );
      const headerRow = labelGuard?.parentElement;
      assert.ok(
        headerRow?.className.includes('flex-wrap'),
        `Expected "${labelText}" card header row to include flex-wrap`,
      );
      const badgeEl = headerRow?.querySelector('span.inline-flex.rounded-md.border');
      assert.ok(badgeEl, `Expected "${labelText}" header row to render a StatusBadge`);
      assert.ok(
        badgeEl.className.includes('whitespace-normal') &&
          badgeEl.className.includes('max-w-full') &&
          !badgeEl.className.includes('whitespace-nowrap'),
        `Expected "${labelText}" StatusBadge to allow wrapping, got: ${badgeEl.className}`,
      );
    }

    // EngineTab: KpiTile header wraps with max-w-full badge wrapper and wrappable Physical/Durability StatusBadges
    fireEvent.click(screen.getByRole('tab', { name: /Engine/i }));
    await waitFor(() => {
      assert.ok(screen.getByText('Speed Index'));
    });

    for (const kpiLabel of ['Physical', 'Durability']) {
      const labelSpan = screen.getByTitle(kpiLabel);
      const kpiHeaderRow = labelSpan.parentElement?.parentElement;
      assert.ok(
        kpiHeaderRow?.className.includes('flex-wrap') && kpiHeaderRow.className.includes('gap-y-1'),
        `Expected KpiTile "${kpiLabel}" header row to include flex-wrap and gap-y-1`,
      );
      const badgeWrapper = kpiHeaderRow?.lastElementChild;
      assert.ok(
        badgeWrapper?.className.includes('max-w-full'),
        `Expected KpiTile "${kpiLabel}" badge wrapper to include max-w-full`,
      );
      const badgeEl = badgeWrapper?.querySelector('span.inline-flex.rounded-md.border');
      assert.ok(badgeEl, `Expected KpiTile "${kpiLabel}" to render a StatusBadge`);
      assert.ok(
        badgeEl.className.includes('whitespace-normal') &&
          !badgeEl.className.includes('whitespace-nowrap'),
        `Expected KpiTile "${kpiLabel}" StatusBadge to allow wrapping, got: ${badgeEl.className}`,
      );
    }

    // RolesTab: role fit rows wrap, role names do not truncate, and StatusBadges wrap without shrink-0
    fireEvent.click(screen.getByRole('tab', { name: /Roles/i }));
    await waitFor(() => {
      assert.ok(screen.getByText('Top In-Possession (IP) Roles'));
    });

    const firstRoleName = analysis.topIpRoles[0]?.role.name;
    assert.ok(firstRoleName, 'Expected at least one top IP role');
    const roleNameEls = screen.getAllByText(firstRoleName);
    const roleNameSpan = roleNameEls.find((el: HTMLElement) => el.tagName === 'SPAN');
    assert.ok(roleNameSpan, `Expected role name span for ${firstRoleName}`);
    assert.ok(
      !roleNameSpan.className.includes('truncate') &&
        roleNameSpan.className.includes('whitespace-normal') &&
        roleNameSpan.className.includes('break-words'),
      `Expected RolesTab role name span to wrap instead of truncate, got: ${roleNameSpan.className}`,
    );
    const roleRow = roleNameSpan.parentElement;
    assert.ok(
      roleRow?.className.includes('flex-wrap'),
      `Expected RolesTab role row to include flex-wrap, got: ${roleRow?.className}`,
    );
    const roleBadge = roleRow?.querySelector('span.inline-flex.rounded-md.border');
    assert.ok(roleBadge, 'Expected RolesTab role row to render a StatusBadge');
    assert.ok(
      roleBadge.className.includes('whitespace-normal') &&
        roleBadge.className.includes('max-w-full') &&
        !roleBadge.className.includes('whitespace-nowrap') &&
        !roleBadge.className.includes('shrink-0'),
      `Expected RolesTab StatusBadge to allow wrapping without shrink-0, got: ${roleBadge.className}`,
    );
  });

  test('R959: injectLazyModuleFault covers AttributesTab, RolesTab, EngineTab, and ContractTab with Reload View recovery', async () => {
    const origError = console.error;
    console.error = () => {};
    const squad = makeComponentSquad();
    const striker = squad.find((p) => p.id === 'st-1') ?? makeComponentPlayer();

    const cases: Array<{ key: string; tabName: RegExp; scopeLabel: string }> = [
      {
        key: 'PlayerDetailModal:AttributesTab',
        tabName: /Attributes|Attrs/i,
        scopeLabel: 'Player Attributes',
      },
      {
        key: 'PlayerDetailModal:RolesTab',
        tabName: /Roles/i,
        scopeLabel: 'Player Roles',
      },
      {
        key: 'PlayerDetailModal:EngineTab',
        tabName: /Engine/i,
        scopeLabel: 'Player Engine & Charts',
      },
      {
        key: 'PlayerDetailModal:ContractTab',
        tabName: /Contract/i,
        scopeLabel: 'Player Contract & Stats',
      },
    ];

    try {
      for (const spec of cases) {
        const clearFault = injectLazyModuleFault({
          kind: 'component',
          key: spec.key,
          error: new Error(`Simulated ${spec.key} chunk failure`),
          times: Number.POSITIVE_INFINITY,
        });

        const view = renderWithProviders(
          <PlayerDetailModal
            player={striker}
            squadPlayers={squad}
            shortlists={[]}
            isManagedClubPlayer
            onClose={() => {}}
            onAddRecruitment={() => {}}
            onAddToShortlist={() => {}}
          />,
        );

        fireEvent.click(screen.getByRole('tab', { name: spec.tabName }));

        const fallbackPattern = new RegExp(
          `${spec.scopeLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} encountered an unexpected data issue`,
          'i',
        );
        await screen.findByText(fallbackPattern, undefined, { timeout: 5000 });

        clearFault();
        fireEvent.click(screen.getByRole('button', { name: 'Reload View' }));

        await waitFor(
          () => {
            assert.equal(
              screen.queryByText(fallbackPattern),
              null,
              `Expected ${spec.key} to recover cleanly after Reload View`,
            );
          },
          { timeout: 5000 },
        );

        view.unmount();
      }
    } finally {
      console.error = origError;
      resetLazyModuleFaults();
    }
  });

  test('R981: emits entity_detail_modal_opened once per open, detail_entity_switched, role fit, attr filter, compare, and quick actions without PII', async () => {
    resetUsageSignalStateForTests();
    resetTelemetryStateForTests();
    const captured: Array<{ event: string; properties?: Record<string, unknown> }> = [];
    await initTelemetry(
      { posthogKey: 'phc_player_modal_r981' },
      {
        loadPostHog: async () => ({
          init: () => {},
          capture: (event, properties) => {
            captured.push({ event, properties });
          },
        }),
      },
    );

    try {
      const squad = makeComponentSquad();
      const firstPlayer = squad[0]!;
      const secondPlayer = squad[1]!;
      const onSelectPlayer = (_next: PlayerRecord) => {};

      const renderModal = (p: PlayerRecord | null) => (
        <CompareTrayProvider>
          <PlayerDetailModal
            player={p}
            squadPlayers={squad}
            shortlists={[]}
            isManagedClubPlayer
            onSelectPlayer={onSelectPlayer}
            onClose={() => {}}
            onAddRecruitment={() => {}}
            onAddToShortlist={() => {}}
            onFindSimilar={() => {}}
          />
        </CompareTrayProvider>
      );

      const { rerender } = render(renderModal(firstPlayer));

      // 1. entity_detail_modal_opened fires once on closed -> open
      const opensAfterMount = captured.filter((e) => e.event === 'entity_detail_modal_opened');
      assert.equal(opensAfterMount.length, 1);
      assert.equal(opensAfterMount[0].properties?.entity_kind, 'player');
      assert.equal(opensAfterMount[0].properties?.has_switcher, true);
      assert.equal(opensAfterMount[0].properties?.is_managed_club, true);

      // 2. Switching via Next button emits detail_entity_switched and does NOT re-emit entity_detail_modal_opened
      const nextBtn = screen.getAllByRole('button', { name: /Next player/i })[0]!;
      fireEvent.click(nextBtn);
      rerender(renderModal(secondPlayer));
      assert.equal(
        captured.filter((e) => e.event === 'entity_detail_modal_opened').length,
        1,
        'In-place player switch must not re-fire entity_detail_modal_opened',
      );
      const switches = captured.filter((e) => e.event === 'detail_entity_switched');
      assert.equal(switches.length, 1);
      assert.equal(switches[0].properties?.entity_kind, 'player');
      assert.equal(switches[0].properties?.method, 'next');

      // 3. Closing and reopening emits entity_detail_modal_opened again
      rerender(renderModal(null));
      rerender(renderModal(firstPlayer));
      assert.equal(captured.filter((e) => e.event === 'entity_detail_modal_opened').length, 2);

      // 4. Desktop quick action click emits player_detail_quick_action_clicked
      const findSimilarBtn = screen.getAllByRole('button', { name: /Find Similar/i })[0]!;
      fireEvent.click(findSimilarBtn);
      const quickActions = captured.filter((e) => e.event === 'player_detail_quick_action_clicked');
      assert.equal(quickActions.length, 1);
      assert.equal(quickActions[0].properties?.action, 'find_similar');

      // 5. Attributes tab: IP role change & mobile pillar filter click
      fireEvent.click(screen.getByRole('tab', { name: /Attributes|Attrs/i }));
      const selects = await waitFor(() => {
        const found = harness.document.querySelectorAll('select');
        assert.ok(found.length >= 2);
        return found;
      });
      const ipSelect = selects[0] as HTMLSelectElement;
      if (ipSelect.options.length > 1) {
        const nextRole =
          Array.from(ipSelect.options).find((o) => o.value !== ipSelect.value)?.value ??
          ipSelect.options[1].value;
        fireEvent.change(ipSelect, { target: { value: nextRole } });
        const roleChanges = captured.filter((e) => e.event === 'player_detail_role_fit_changed');
        assert.equal(roleChanges.length, 1);
        assert.equal(roleChanges[0].properties?.phase, 'in_possession');
      }

      const mentalBtn = screen.getByRole('button', { name: 'Mental' });
      fireEvent.click(mentalBtn);
      fireEvent.click(mentalBtn); // clicking active group stays silent
      const attrFilters = captured.filter((e) => e.event === 'player_detail_attr_filter_changed');
      assert.equal(attrFilters.length, 1);
      assert.equal(attrFilters[0].properties?.group, 'mental');

      // 6. Zero PII in any emitted event
      for (const entry of captured) {
        const serialized = JSON.stringify(entry.properties ?? {});
        assert.equal(serialized.includes(firstPlayer.name), false);
        assert.equal(serialized.includes(secondPlayer.name), false);
        assert.equal(serialized.includes(firstPlayer.id), false);
      }
    } finally {
      resetTelemetryStateForTests();
      resetUsageSignalStateForTests();
    }
  });
});
