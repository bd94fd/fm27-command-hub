import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { WorkspaceViewShell } from '../components/shell/WorkspaceViewShell';
import { InlineMetricStrip } from '../components/shell/InlineMetricStrip';
import { StatusPillOverflow } from '../components/StatusPillOverflow';
import { MetaRatingBadge } from '../components/meta/MetaRatingBadge';
import { SquadListToolbar } from '../components/squad/SquadListToolbar';
import {
  STATUS_PILL_CAPS,
  STATUS_PRIORITY,
  type PrioritizedStatusPill,
} from '../design/statusTokens';
import { verdictBadgeClass } from '../components/recruitment/recruitmentBadges';
import { durabilityBadgeClass, renewalBadgeClass } from '../components/squad/squadBadges';
import { SQUAD_SORT_CATEGORIES } from './squadSortCatalog';
import type { PlayerRecord } from '../types/fm27';

const DISALLOWED_HUE_RE = /\b(?:purple|indigo|cyan|orange)-/;

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'p1',
    number: 8,
    name: 'Test Player',
    position: 'CM',
    apps: '20',
    minutes: 1650,
    rating: 7.1,
    goals: 4,
    xG: 3.2,
    xGPer90: 0.17,
    assists: 5,
    xA: 4.1,
    xAPer90: 0.22,
    drbPer90: 1.4,
    prPassesPer90: 6.2,
    hdrPct: 52,
    intPer90: 1.8,
    tckPct: 74,
    personality: 'Balanced',
    age: 24,
    nation: 'England',
    ability: 3.5,
    potential: 4,
    wagePw: 45000,
    expires: '2028',
    status: 'Starter',
    ipRole: 'Deep-Lying Playmaker',
    oopRole: 'Central Midfielder',
    notes: '',
    attributes: {
      pace: 13,
      acceleration: 13,
      stamina: 14,
      strength: 12,
      jumpingReach: 11,
      agility: 13,
      balance: 13,
      determination: 14,
      offTheBall: 13,
      anticipation: 14,
      decisions: 14,
      composure: 13,
      concentration: 13,
      workRate: 14,
      positioning: 13,
      vision: 14,
      passing: 14,
      firstTouch: 14,
      dribbling: 13,
      finishing: 11,
      tackling: 12,
      marking: 11,
      crossing: 12,
      technique: 14,
    },
    ...overrides,
  };
}

describe('R192 unified status tokens, pill caps, and shared view shell', () => {
  it('renders WorkspaceViewShell with strip header, elevated primary canvas, and optional recessed rail', () => {
    const html = renderToStaticMarkup(
      React.createElement(WorkspaceViewShell, {
        header: React.createElement('h1', null, 'Transfers'),
        toolbar: React.createElement('div', null, 'Toolbar controls'),
        rail: React.createElement('div', null, 'Club Strategy'),
        railLabel: 'Club Strategy and Finances',
        railClassName: 'hidden lg:block',
        children: React.createElement('div', null, 'Primary queue content'),
      }),
    );
    assert.ok(html.includes('data-view-shell="workspace"'));
    assert.ok(html.includes('data-surface="strip"'));
    assert.ok(html.includes('data-surface="elevated"'));
    assert.ok(html.includes('data-surface="recessed"'));
    assert.ok(html.includes('aria-label="Club Strategy and Finances"'));
    assert.ok(html.includes('hidden lg:block'));
  });

  it('renders InlineMetricStrip in horizontal and stacked modes', () => {
    const horizontalHtml = renderToStaticMarkup(
      React.createElement(InlineMetricStrip, {
        ariaLabel: 'Expiring contract summary',
        items: [
          {
            id: 'exp',
            label: 'Expiring',
            value: '4 players',
            valueClassName: 'text-amber-700 dark:text-amber-300',
          },
          {
            id: 'wage',
            label: 'Wage at risk',
            value: '£120K/wk',
            valueClassName: 'text-rose-700 dark:text-rose-300',
          },
          {
            id: 'renew',
            label: 'Renew',
            value: '2',
            valueClassName: 'text-emerald-700 dark:text-emerald-300',
          },
        ],
      }),
    );
    assert.ok(horizontalHtml.includes('Expiring'));
    assert.ok(horizontalHtml.includes('£120K/wk'));
    assert.ok(horizontalHtml.includes('text-amber-700'));
    assert.ok(horizontalHtml.includes('text-rose-700'));

    const stackedHtml = renderToStaticMarkup(
      React.createElement(InlineMetricStrip, {
        layout: 'stacked',
        items: [
          {
            id: 'runway',
            label: 'Runway',
            value: '18 mo',
            valueClassName: 'text-sky-700 dark:text-sky-300',
          },
        ],
      }),
    );
    assert.ok(stackedHtml.includes('Runway'));
    assert.ok(stackedHtml.includes('18 mo'));
    assert.ok(stackedHtml.includes('text-sky-700'));
  });

  it('caps visible pills at 2 (card) and 3 (modal header) and renders an accessible +N more trigger', () => {
    const pills: PrioritizedStatusPill[] = [
      {
        id: '1',
        label: 'Injured',
        ariaLabel: 'Injured',
        tone: 'critical',
        priority: STATUS_PRIORITY.availabilityCritical,
      },
      {
        id: '2',
        label: 'Exp 2026',
        ariaLabel: 'Expiring 2026',
        tone: 'warning',
        priority: STATUS_PRIORITY.contractCritical,
      },
      {
        id: '3',
        label: 'Renew Now',
        ariaLabel: 'Renew Now',
        tone: 'positive',
        priority: STATUS_PRIORITY.verdictOrFit,
      },
      {
        id: '4',
        label: 'On Loan',
        ariaLabel: 'On Loan',
        tone: 'info',
        priority: STATUS_PRIORITY.availabilityInfo,
      },
      {
        id: '5',
        label: 'Fragile',
        ariaLabel: 'Fragile',
        tone: 'critical',
        priority: STATUS_PRIORITY.secondaryMeta,
      },
    ];

    const cardHtml = renderToStaticMarkup(
      React.createElement(StatusPillOverflow, {
        pills,
        maxVisible: STATUS_PILL_CAPS.card,
        popoverAriaLabel: 'All statuses for Test Player',
      }),
    );
    assert.ok(cardHtml.includes('Injured'));
    assert.ok(cardHtml.includes('Exp 2026'));
    assert.ok(!cardHtml.includes('On Loan'));
    assert.ok(cardHtml.includes('+3 more'));
    assert.ok(cardHtml.includes('aria-haspopup="dialog"'));
    assert.ok(cardHtml.includes('aria-expanded="false"'));

    const modalHtml = renderToStaticMarkup(
      React.createElement(StatusPillOverflow, {
        pills,
        maxVisible: STATUS_PILL_CAPS.modalHeader,
        popoverAriaLabel: 'All statuses for Test Player',
        trailingSlot: React.createElement('span', null, 'Meta Slot'),
      }),
    );
    assert.ok(modalHtml.includes('Renew Now'));
    assert.ok(modalHtml.includes('+2 more'));
    assert.ok(modalHtml.includes('Meta Slot'));
  });

  it('styles MetaRatingBadge by tier (neutral slate for Solid, emerald only for Elite)', () => {
    const solidPlayer = makePlayer();
    const solidHtml = renderToStaticMarkup(
      React.createElement(MetaRatingBadge, { player: solidPlayer }),
    );
    assert.ok(solidHtml.includes('Meta'));
    assert.ok(!solidHtml.includes('bg-emerald-500/15'));

    const elitePlayer = makePlayer({
      attributes: {
        pace: 18,
        acceleration: 18,
        stamina: 17,
        strength: 16,
        jumpingReach: 16,
        agility: 17,
        balance: 17,
        determination: 18,
        offTheBall: 17,
        anticipation: 18,
        decisions: 18,
        composure: 17,
        concentration: 17,
        workRate: 17,
        positioning: 17,
        vision: 18,
        passing: 18,
        firstTouch: 18,
        dribbling: 18,
        finishing: 17,
        tackling: 16,
        marking: 16,
        crossing: 17,
        technique: 18,
      },
    });
    const eliteHtml = renderToStaticMarkup(
      React.createElement(MetaRatingBadge, { player: elitePlayer }),
    );
    assert.ok(eliteHtml.includes('bg-emerald-500/15'));
  });

  it('removes duplicate sort-category chip row from SquadListToolbar and groups sort options via optgroup', () => {
    const html = renderToStaticMarkup(
      React.createElement(SquadListToolbar, {
        youthReservesCount: 5,
        firstTeamCount: 22,
        players: [makePlayer()],
        squadUnitFilter: 'FIRST_TEAM',
        setSquadUnitFilter: () => {},
        activePresetId: 'overview',
        setActivePresetId: () => {},
        search: '',
        setSearch: () => {},
        sortBy: 'position',
        sortDir: 'asc',
        setSortDir: () => {},
        handleSortSelect: () => {},
        filtersOpen: false,
        setFiltersOpen: () => {},
        columnsOpen: false,
        setColumnsOpen: () => {},
        activeSecondaryFilterCount: 0,
        hasCustomColumnsForPreset: false,
        displayMode: 'table',
        setDisplayMode: () => {},
        setDisplayManuallySet: () => {},
      }),
    );
    assert.ok(!html.includes('aria-label="Sort metric category"'));
    for (const cat of SQUAD_SORT_CATEGORIES) {
      assert.ok(html.includes(`<optgroup label="${cat.label}">`), `Missing optgroup ${cat.label}`);
    }
    assert.ok(html.includes('aria-label="Squad view presets"'));
  });

  it('emits zero disallowed hues (purple/indigo/cyan/orange) from squad and recruitment badge helpers', () => {
    const samples = [
      verdictBadgeClass('Renew Now'),
      verdictBadgeClass('Protect Youth Asset'),
      verdictBadgeClass('Hold'),
      verdictBadgeClass('Loan Out'),
      verdictBadgeClass('Replace Before Selling'),
      verdictBadgeClass('Sell / Transfer List'),
      verdictBadgeClass('Let Expire'),
      durabilityBadgeClass('Ironman'),
      durabilityBadgeClass('Reliable'),
      durabilityBadgeClass('Manage Load'),
      durabilityBadgeClass('Fragile'),
      renewalBadgeClass('Expiring Soon'),
      renewalBadgeClass('Monitor'),
      renewalBadgeClass('Secure'),
    ];
    for (const cls of samples) {
      assert.doesNotMatch(cls, DISALLOWED_HUE_RE);
    }
  });
});
