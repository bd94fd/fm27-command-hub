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
import {
  buildClubSharePayloadV2,
  buildShortlistSharePayload,
  buildTacticsSharePayload,
  encodeSharePayloadWithBudget,
  encodeShareSummary,
  type ShareSummary,
} from '../utils/shareSummary';
import { SharedReportView } from './SharedReportView';

describe('SharedReportView interactive component tests', () => {
  let harness: ComponentTestHarness;

  beforeEach(() => {
    harness = createComponentTestHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  test('decodes and renders a valid club share token with currency badge, tactic, top players, and hub return button', () => {
    let openedHub = 0;
    const summary: ShareSummary = {
      v: 1,
      club: 'KVV Zelzate',
      saveDate: '14/03/2027',
      created: '2027-03-14',
      currency: '€',
      squad: 26,
      staff: 11,
      wageBillPw: 18500,
      wageBudgetPw: 22000,
      balance: 2_400_000,
      runway: '18 months',
      tactic: {
        f: '4-3-3 DM Wide',
        p: 'Balanced',
        m: 'Positive',
        rd: 82,
      },
      top: [
        { n: 'Sam Peeters', r: '7.65', p: 'ST' },
        { n: 'Kobe Wouters', r: '7.52', p: 'MC' },
      ],
    };
    const token = encodeShareSummary(summary);
    assert.ok(token);

    render(
      <SharedReportView
        rawToken={token}
        onOpenOwnHub={() => {
          openedHub += 1;
        }}
      />,
    );

    assert.ok(screen.getByRole('heading', { level: 1, name: 'KVV Zelzate' }));
    assert.equal(screen.getByTestId('shared-currency-badge').textContent, 'EUR €');
    assert.ok(screen.getByText('4-3-3 DM Wide'));
    assert.ok(screen.getByText('Rest-Defence 82/100'));
    assert.ok(screen.getByText('Sam Peeters'));
    assert.ok(screen.getByText('Kobe Wouters'));
    assert.equal(screen.queryByText(/Older share link without currency metadata/), null);

    fireEvent.click(screen.getByRole('button', { name: 'Open FM27 Command Hub' }));
    assert.equal(openedHub, 1);
  });

  test('renders legacy currency disclosure when explicit currency metadata is absent', () => {
    const legacySummary: ShareSummary = {
      v: 1,
      club: 'Legacy FC',
      saveDate: '01/09/2026',
      created: '2026-09-01',
      squad: 22,
      staff: 8,
      wageBillPw: null,
      wageBudgetPw: null,
      balance: 500_000,
      runway: '',
      top: [],
    };
    const token = encodeShareSummary(legacySummary);
    assert.ok(token);

    render(<SharedReportView rawToken={token} onOpenOwnHub={() => {}} />);

    assert.equal(screen.getByTestId('shared-currency-badge').textContent, 'GBP £');
    assert.ok(screen.getByText(/Older share link without currency metadata/));
  });

  test('renders invalid-token fallback, focuses the heading, and invokes onOpenOwnHub', () => {
    let openedHub = 0;

    render(
      <SharedReportView
        rawToken="corrupted-truncated-token-1234567890"
        onOpenOwnHub={() => {
          openedHub += 1;
        }}
      />,
    );

    const heading = screen.getByRole('heading', { level: 1, name: 'This link is not valid' });
    assert.equal(harness.document.activeElement, heading);
    assert.ok(screen.getByText(/corrupted-truncated-toke/));

    fireEvent.click(screen.getByRole('button', { name: 'Open FM27 Command Hub' }));
    assert.equal(openedHub, 1);
  });

  test('R497: renders Try Sample Club alongside Open FM27 Command Hub on club, tactics, and shortlist shared views', () => {
    const openModes: Array<string | undefined> = [];
    const sampleModes: Array<string | undefined> = [];

    // 1. Club summary shared view
    const clubSummary: ShareSummary = {
      v: 1,
      club: 'Club Brugge',
      saveDate: '14/03/2027',
      created: '2027-03-14',
      currency: '€',
      squad: 25,
      staff: 12,
      wageBillPw: 120_000,
      wageBudgetPw: 150_000,
      balance: 15_000_000,
      runway: '24 months',
      top: [],
    };
    const clubToken = encodeShareSummary(clubSummary)!;
    const clubRender = render(
      <SharedReportView
        rawToken={clubToken}
        onOpenOwnHub={(mode) => openModes.push(mode)}
        onTrySampleClub={(mode) => sampleModes.push(mode)}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Open FM27 Command Hub/i }));
    fireEvent.click(screen.getByRole('button', { name: /Try Sample Club/i }));
    clubRender.unmount();

    // 2. Tactics shared view
    const tacticsPayload = buildTacticsSharePayload({
      clubName: 'Arsenal FC',
      saveDate: '14 Dec 2026',
      formation: '4-3-3 DM Wide',
      presetName: 'Home',
      mentality: 'Positive',
      restDefenseStructure: '2-3 Rest-Defence',
      restDefenseScore: 84,
      avgFitPct: 91,
      teamInstructions: {
        inPossession: ['Play Out of Defence'],
        inTransition: ['Counter-Press'],
        outOfPossession: ['High Press'],
      },
      slots: [
        {
          slotId: 'GK',
          label: 'GK',
          playerName: 'David Raya',
          ipRole: 'Sweeper Keeper',
          oopRole: 'Goalkeeper',
          ipFitPct: 90,
          oopFitPct: 88,
          combinedFitPct: 89,
          abilityStars: 4.5,
        },
        {
          slotId: 'ST',
          label: 'ST',
          playerName: 'Unassigned',
          ipRole: '',
          oopRole: 'Pressing Forward',
          ipFitPct: null,
          oopFitPct: 75,
          combinedFitPct: null,
          abilityStars: null,
        },
      ],
      generatedAt: new Date('2026-12-16T12:00:00Z'),
    });
    const tacticsRender = render(
      <SharedReportView
        rawToken="tactics-token"
        summary={tacticsPayload}
        onOpenOwnHub={(mode) => openModes.push(mode)}
        onTrySampleClub={(mode) => sampleModes.push(mode)}
      />,
    );
    fireEvent.click(screen.getByRole('tab', { name: 'In-Possession' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Out-of-Possession' }));
    assert.ok(screen.getByText('Play Out of Defence'));
    assert.ok(screen.getByText('Counter-Press'));
    assert.ok(screen.getByText('High Press'));
    fireEvent.click(screen.getByRole('button', { name: /Open FM27 Command Hub/i }));
    fireEvent.click(screen.getByRole('button', { name: /Try Sample Club/i }));
    tacticsRender.unmount();

    // 3. Shortlist shared view
    const shortlistPayload = buildShortlistSharePayload({
      clubName: 'KVV Zelzate',
      saveDate: '14/03/2027',
      shortlistName: 'Summer Striker Targets',
      description: 'Priority summer recruitment shortlist',
      targets: [
        {
          name: 'Alex Mercer',
          position: 'ST',
          age: 21,
          currentClub: 'Lommel SK',
          tierLabel: 'Priority',
          bestIpRole: 'Channel Forward',
          ipRoleFitPct: 88,
          feeLabel: '€2.5M',
          contractLabel: 'Jun 2028',
        },
        {
          name: 'Luca De Smet',
          position: 'MC',
          age: null,
          currentClub: 'KRC Genk',
          tierLabel: 'Strong Loan',
          bestIpRole: 'Box-to-Box Midfielder',
          ipRoleFitPct: null,
          feeLabel: 'Loan',
          contractLabel: 'Jun 2027',
        },
        {
          name: 'Bram Peeters',
          position: 'DC',
          age: 23,
          currentClub: 'Cercle Brugge',
          tierLabel: 'Watchlist',
          bestIpRole: 'Ball-Playing Defender',
          ipRoleFitPct: 79,
          feeLabel: 'Free',
          contractLabel: 'Jun 2026',
        },
        {
          name: 'Niels Vermeer',
          position: 'GK',
          age: 25,
          currentClub: 'KV Kortrijk',
          tierLabel: 'Depth',
          bestIpRole: 'Sweeper Keeper',
          ipRoleFitPct: 74,
          feeLabel: '€400K',
          contractLabel: 'Jun 2027',
        },
      ],
      generatedAt: new Date('2027-03-14T12:00:00Z'),
    });
    const shortlistRender = render(
      <SharedReportView
        rawToken="shortlist-token"
        summary={shortlistPayload}
        onOpenOwnHub={(mode) => openModes.push(mode)}
        onTrySampleClub={(mode) => sampleModes.push(mode)}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Open FM27 Command Hub/i }));
    fireEvent.click(screen.getByRole('button', { name: /Try Sample Club/i }));
    shortlistRender.unmount();

    assert.deepEqual(openModes, ['club', 'tactics', 'shortlist']);
    assert.deepEqual(sampleModes, ['club', 'tactics', 'shortlist']);
  });

  test('R638: renders Demo Mode sample-club badge on demo club, tactics, and shortlist views and omits it on real saves', () => {
    const demoClubPayload = buildClubSharePayloadV2({
      clubName: 'FC Northbridge',
      saveDate: '14 Nov 2026',
      players: [{ name: 'Sam Northbridge', position: 'ST', rating: 7.4 }],
      isDemoMode: true,
      generatedAt: new Date('2026-12-20T12:00:00Z'),
    });
    const demoClubToken = encodeSharePayloadWithBudget(demoClubPayload).token!;
    const clubRender = render(
      <SharedReportView rawToken={demoClubToken} onOpenOwnHub={() => {}} />,
    );
    assert.equal(screen.getByTestId('shared-demo-badge').textContent, 'Demo Mode · Sample club');
    clubRender.unmount();

    const realClubPayload = buildClubSharePayloadV2({
      clubName: 'KVV Zelzate',
      saveDate: '14/03/2027',
      players: [{ name: 'Sam Peeters', position: 'ST', rating: 7.5 }],
      generatedAt: new Date('2026-12-20T12:00:00Z'),
    });
    const realClubToken = encodeSharePayloadWithBudget(realClubPayload).token!;
    const realClubRender = render(
      <SharedReportView rawToken={realClubToken} onOpenOwnHub={() => {}} />,
    );
    assert.equal(screen.queryByTestId('shared-demo-badge'), null);
    realClubRender.unmount();

    const demoTacticsPayload = buildTacticsSharePayload({
      clubName: 'FC Northbridge',
      saveDate: '14 Nov 2026',
      formation: '4-3-3 DM Wide',
      slots: [
        {
          slotId: 'GK',
          label: 'GK',
          playerName: 'Alex Keeper',
          ipRole: 'Sweeper Keeper',
          oopRole: 'Sweeper Keeper',
          combinedFitPct: 85,
          abilityStars: 3.5,
        },
      ],
      isDemoMode: true,
      generatedAt: new Date('2026-12-20T12:00:00Z'),
    });
    const tacticsRender = render(
      <SharedReportView
        rawToken="demo-tactics"
        summary={demoTacticsPayload}
        onOpenOwnHub={() => {}}
      />,
    );
    assert.equal(screen.getByTestId('shared-demo-badge').textContent, 'Demo Mode · Sample club');
    tacticsRender.unmount();

    const demoShortlistPayload = buildShortlistSharePayload({
      clubName: 'FC Northbridge',
      saveDate: '14 Nov 2026',
      shortlistName: 'Demo Targets',
      targets: [],
      isDemoMode: true,
      generatedAt: new Date('2026-12-20T12:00:00Z'),
    });
    const shortlistRender = render(
      <SharedReportView
        rawToken="demo-shortlist"
        summary={demoShortlistPayload}
        onOpenOwnHub={() => {}}
      />,
    );
    assert.equal(screen.getByTestId('shared-demo-badge').textContent, 'Demo Mode · Sample club');
    shortlistRender.unmount();
  });

  test('R866: renders Fast Sync warning StatusBadge when clubSummary.fastSync is true and hides it for Full Sync links', () => {
    const fastSyncPayload = buildClubSharePayloadV2({
      clubName: 'KVV Zelzate',
      saveDate: '15/08/2026',
      players: [{ name: 'Sam Peeters', position: 'ST', rating: 7.4 }],
      isFastSync: true,
      generatedAt: new Date('2026-12-27T12:00:00Z'),
    });
    const fastSyncToken = encodeSharePayloadWithBudget(fastSyncPayload).token!;
    const fastSyncRender = render(
      <SharedReportView rawToken={fastSyncToken} onOpenOwnHub={() => {}} />,
    );
    assert.equal(
      screen.getByTestId('shared-fast-sync-badge').textContent,
      'Fast Sync · Partial save',
    );
    assert.equal(screen.queryByTestId('shared-demo-badge'), null);
    fastSyncRender.unmount();

    const fullSyncPayload = buildClubSharePayloadV2({
      clubName: 'KVV Zelzate',
      saveDate: '15/08/2026',
      players: [{ name: 'Sam Peeters', position: 'ST', rating: 7.4 }],
      isFastSync: false,
      generatedAt: new Date('2026-12-27T12:00:00Z'),
    });
    const fullSyncToken = encodeSharePayloadWithBudget(fullSyncPayload).token!;
    const fullSyncRender = render(
      <SharedReportView rawToken={fullSyncToken} onOpenOwnHub={() => {}} />,
    );
    assert.equal(screen.queryByTestId('shared-fast-sync-badge'), null);
    fullSyncRender.unmount();
  });
});
