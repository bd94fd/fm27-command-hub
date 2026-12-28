import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { WorkspaceViewShell } from '../components/shell/WorkspaceViewShell';
import { InlineMetricStrip } from '../components/shell/InlineMetricStrip';
import fs from 'node:fs';
import path from 'node:path';
import { StatusPillOverflow } from '../components/StatusPillOverflow';
import { StatusBadge } from '../components/ui/StatusBadge';
import { MetaRatingBadge } from '../components/meta/MetaRatingBadge';
import { SquadListToolbar } from '../components/squad/SquadListToolbar';
import {
  STATUS_PILL_CAPS,
  STATUS_PRIORITY,
  getLoanContextTone,
  getPositionalDepthTone,
  getShortlistTierTone,
  getStatusBadgeClass,
  mapLegacyColorToSemanticTone,
  type PrioritizedStatusPill,
  type SemanticTone,
} from '../design/statusTokens';
import { physicalTierClass } from '../components/squad/squadBadges';
import { durabilityBadgeClass } from './playerDetailFormat';
import { SQUAD_SORT_CATEGORIES } from './squadSortCatalog';
import type { PlayerRecord } from '../types/fm27';

const DISALLOWED_HUE_RE = /\b(?:purple|indigo|cyan|orange|teal|violet)-/;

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

  it('renders InlineMetricStrip in horizontal and stacked modes with semantic dt/dd sublabel markup', () => {
    const assertValidDefinitionListGroups = (html: string) => {
      const tokenRe = /<(\/?)([a-z0-9]+)\b[^>]*>/gi;
      const stack: string[] = [];
      let groupCount = 0;

      for (const match of html.matchAll(tokenRe)) {
        const isClosing = match[1] === '/';
        const tag = match[2].toLowerCase();

        if (isClosing) {
          assert.equal(stack.pop(), tag, `Mismatched closing tag </${tag}>`);
          continue;
        }

        const parent = stack[stack.length - 1];
        const grandparent = stack[stack.length - 2];

        if (parent === 'dl') {
          assert.equal(tag, 'div', `<dl> must only wrap groups in <div>, found <${tag}>`);
          groupCount += 1;
        } else if (grandparent === 'dl' && parent === 'div') {
          assert.ok(
            tag === 'dt' || tag === 'dd',
            `<dl> > <div> must only contain <dt> or <dd> direct children, found <${tag}>`,
          );
        }

        stack.push(tag);
      }

      assert.equal(stack.length, 0, 'Unclosed HTML tags in InlineMetricStrip output');
      assert.ok(groupCount > 0, 'Expected at least one <dl> > <div> group');
    };

    const horizontalHtml = renderToStaticMarkup(
      React.createElement(InlineMetricStrip, {
        ariaLabel: 'Expiring contract summary',
        items: [
          {
            id: 'exp',
            label: 'Expiring',
            value: '4 players',
            sublabel: '2 key starters',
            valueClassName: 'text-amber-700 dark:text-amber-300',
            sublabelClassName: 'text-amber-600 dark:text-amber-400',
          },
          {
            id: 'wage',
            label: 'Wage at risk',
            value: '£120K/wk',
            sublabel: 0,
            valueClassName: 'text-rose-700 dark:text-rose-300',
          },
          {
            id: 'renew',
            label: 'Renew',
            value: '2',
            sublabel: '',
            valueClassName: 'text-emerald-700 dark:text-emerald-300',
          },
          {
            id: 'false-sub',
            label: 'Release',
            value: '1',
            sublabel: false,
          },
        ],
      }),
    );
    assert.ok(horizontalHtml.includes('Expiring'));
    assert.ok(horizontalHtml.includes('2 key starters'));
    assert.ok(horizontalHtml.includes('text-amber-600'));
    assert.ok(horizontalHtml.includes('£120K/wk'));
    assert.ok(horizontalHtml.includes('>0</dd>'));
    assert.ok(horizontalHtml.includes('text-amber-700'));
    assert.ok(horizontalHtml.includes('text-rose-700'));
    assert.equal(
      (horizontalHtml.match(/<dd\b/g) ?? []).length,
      6,
      'Horizontal strip should render 4 value <dd> + 2 non-empty sublabel <dd> (omitting "" and false)',
    );
    assertValidDefinitionListGroups(horizontalHtml);

    const stackedHtml = renderToStaticMarkup(
      React.createElement(InlineMetricStrip, {
        layout: 'stacked',
        items: [
          {
            id: 'runway',
            label: 'Runway',
            value: '18 mo',
            sublabel: 'Above board target',
            valueClassName: 'text-sky-700 dark:text-sky-300',
          },
          {
            id: 'debt',
            label: 'Net debt',
            value: '£0',
            sublabel: 0,
          },
          {
            id: 'empty-sub',
            label: 'Empty',
            value: '--',
            sublabel: '',
          },
          {
            id: 'bool-sub',
            label: 'Flag',
            value: 'OK',
            sublabel: false,
          },
        ],
      }),
    );
    assert.ok(stackedHtml.includes('Runway'));
    assert.ok(stackedHtml.includes('18 mo'));
    assert.ok(stackedHtml.includes('Above board target'));
    assert.ok(stackedHtml.includes('>0</dd>'));
    assert.ok(stackedHtml.includes('text-sky-700'));
    assert.equal(
      (stackedHtml.match(/<dd\b/g) ?? []).length,
      6,
      'Stacked strip should render 4 value <dd> + 2 non-empty sublabel <dd> (omitting "" and false)',
    );
    assertValidDefinitionListGroups(stackedHtml);

    // R702: custom gridClassName, per-item className, automatic title tooltips, and ReactNode overrides
    const proportionalHtml = renderToStaticMarkup(
      React.createElement(InlineMetricStrip, {
        ariaLabel: 'Proportional player metrics',
        gridClassName: 'grid-cols-2 md:grid-cols-12',
        items: [
          {
            id: 'wage',
            label: 'Wage',
            value: '£4.2K/wk',
            className: 'md:col-span-2',
          },
          {
            id: 'mins',
            label: 'Season Mins',
            value: '2 (2) apps · 210m · 6.74',
            sublabel: 210,
            className: 'md:col-span-4',
          },
          {
            id: 'custom-node',
            label: 'Status',
            value: React.createElement('span', null, 'Key Starter'),
            sublabel: React.createElement('span', null, 'Peak'),
            valueTitle: 'Key Starter (Squad Leader)',
            sublabelTitle: 'Peak readiness',
            className: 'md:col-span-6',
          },
        ],
      }),
    );
    assert.ok(proportionalHtml.includes('grid-cols-2 md:grid-cols-12'));
    assert.ok(proportionalHtml.includes('md:col-span-2'));
    assert.ok(proportionalHtml.includes('md:col-span-4'));
    assert.ok(proportionalHtml.includes('md:col-span-6'));
    assert.ok(proportionalHtml.includes('title="Season Mins"'));
    assert.ok(proportionalHtml.includes('title="2 (2) apps · 210m · 6.74"'));
    assert.ok(proportionalHtml.includes('title="210"'));
    assert.ok(proportionalHtml.includes('title="Key Starter (Squad Leader)"'));
    assert.ok(proportionalHtml.includes('title="Peak readiness"'));
    assertValidDefinitionListGroups(proportionalHtml);
  });

  it('R703: InlineMetricStrip applies density-aware KPI scale for size="summary" and size="compact" in both layouts', () => {
    const sampleItems = [
      {
        id: 'wage-at-risk',
        label: 'Wage at risk',
        value: '£656.0K/wk',
        valueTitle: 'Exact: £656,000/wk',
        valueClassName: 'text-amber-600 dark:text-amber-300',
      },
    ];

    const compactHorizontal = renderToStaticMarkup(
      React.createElement(InlineMetricStrip, { items: sampleItems }),
    );
    assert.ok(
      compactHorizontal.includes(
        'font-mono text-sm sm:text-base font-bold tabular-nums leading-tight break-words text-amber-600 dark:text-amber-300',
      ),
    );
    assert.ok(!compactHorizontal.includes('truncate'));
    assert.ok(!compactHorizontal.includes('type-kpi-value'));
    assert.ok(compactHorizontal.includes('title="Exact: £656,000/wk"'));

    const compactStacked = renderToStaticMarkup(
      React.createElement(InlineMetricStrip, { layout: 'stacked', items: sampleItems }),
    );
    assert.ok(
      compactStacked.includes(
        'font-mono text-sm sm:text-base font-bold tabular-nums leading-tight break-words text-amber-600 dark:text-amber-300',
      ),
    );
    assert.ok(!compactStacked.includes('type-kpi-value'));
    assert.ok(compactStacked.includes('title="Exact: £656,000/wk"'));

    const summaryHorizontal = renderToStaticMarkup(
      React.createElement(InlineMetricStrip, { size: 'summary', items: sampleItems }),
    );
    assert.ok(
      summaryHorizontal.includes('type-kpi-value break-words text-amber-600 dark:text-amber-300'),
    );
    assert.ok(!summaryHorizontal.includes('truncate'));
    assert.ok(!summaryHorizontal.includes('text-sm sm:text-base'));

    const summaryStacked = renderToStaticMarkup(
      React.createElement(InlineMetricStrip, {
        layout: 'stacked',
        size: 'summary',
        items: sampleItems,
      }),
    );
    assert.ok(
      summaryStacked.includes('type-kpi-value break-words text-amber-600 dark:text-amber-300'),
    );

    const summaryCallers = [
      'src/components/recruitment/ContractExpiryCentre.tsx',
      'src/components/recruitment/RecruitmentHeader.tsx',
      'src/components/ClubGovernanceBanner.tsx',
      'src/components/SaveSnapshotDiffPanel.tsx',
      'src/components/recruitment/LoanStrategyView.tsx',
      'src/components/ScoutTargetDetailModal.tsx',
    ];
    for (const rel of summaryCallers) {
      const src = fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
      assert.match(
        src,
        /<InlineMetricStrip[\s\S]*?size="summary"/,
        `Expected top-level summary caller ${rel} to pass size="summary" to InlineMetricStrip`,
      );
    }

    const compactCallers = [
      'src/components/recruitment/SquadAdviceView.tsx',
      'src/components/recruitment/ContractHorizonView.tsx',
    ];
    for (const rel of compactCallers) {
      const src = fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
      assert.doesNotMatch(
        src,
        /<InlineMetricStrip[\s\S]*?size="summary"/,
        `Expected dense per-row caller ${rel} to remain on size="compact"`,
      );
    }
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

  it('emits zero disallowed hues (purple/indigo/cyan/orange/teal/violet) from squad, recruitment, and R236 domain helpers', () => {
    const samples = [
      durabilityBadgeClass('Ironman'),
      durabilityBadgeClass('Reliable'),
      durabilityBadgeClass('Manage Load'),
      durabilityBadgeClass('Fragile'),
      physicalTierClass('Elite'),
      physicalTierClass('Strong'),
      physicalTierClass('Average'),
      physicalTierClass('Below Par'),
      physicalTierClass('Unrated'),
      ...(['critical', 'warning', 'positive', 'info', 'neutral'] as SemanticTone[]).map((tone) =>
        getStatusBadgeClass(tone),
      ),
    ];
    for (const cls of samples) {
      assert.doesNotMatch(cls, DISALLOWED_HUE_RE);
    }
  });

  it('R236: renders StatusBadge with locked rounded-md geometry, 12px type-meta, and canonical semantic tones', () => {
    const tones: SemanticTone[] = ['critical', 'warning', 'positive', 'info', 'neutral'];
    for (const tone of tones) {
      const html = renderToStaticMarkup(
        React.createElement(StatusBadge, {
          tone,
          icon: React.createElement('span', null, '!'),
          children: `Tone ${tone}`,
        }),
      );
      assert.ok(html.includes('rounded-md'), `StatusBadge (${tone}) must use rounded-md`);
      assert.ok(html.includes('type-meta'), `StatusBadge (${tone}) must use 12px type-meta`);
      assert.ok(html.includes(`Tone ${tone}`));
      assert.doesNotMatch(html, DISALLOWED_HUE_RE);
      assert.doesNotMatch(html, /\bopacity-(?:70|75|80)\b/);
    }

    const interactiveHtml = renderToStaticMarkup(
      React.createElement(StatusBadge, {
        tone: 'info',
        interactive: true,
        title: 'Details',
        children: 'Info',
      }),
    );
    assert.ok(interactiveHtml.includes('title="Details"'));
    assert.ok(interactiveHtml.includes('hover:'));
    assert.ok(
      interactiveHtml.includes('whitespace-normal') &&
        interactiveHtml.includes('break-words') &&
        interactiveHtml.includes('max-w-full') &&
        interactiveHtml.includes('text-left'),
      'R874: StatusBadge must wrap by default with break-words, max-w-full, and text-left',
    );
    assert.doesNotMatch(interactiveHtml, /\bwhitespace-nowrap\b/);

    const nowrapHtml = renderToStaticMarkup(
      React.createElement(StatusBadge, {
        tone: 'neutral',
        wrap: false,
        children: 'Single Token',
      }),
    );
    assert.match(nowrapHtml, /\bwhitespace-nowrap\b/);
    assert.doesNotMatch(nowrapHtml, /\bwhitespace-normal\b/);
  });

  it('R236: maps positional depth, shortlist tier, loan context, and legacy colors to canonical tones', () => {
    assert.equal(getPositionalDepthTone('Need Signing'), 'critical');
    assert.equal(getPositionalDepthTone('Promote Internal'), 'positive');
    assert.equal(getPositionalDepthTone('Covered'), 'positive');
    assert.equal(getPositionalDepthTone('Succession Gap'), 'info');
    assert.equal(getPositionalDepthTone('Overstocked'), 'warning');

    assert.equal(getShortlistTierTone('emerald'), 'positive');
    assert.equal(getShortlistTierTone('sky'), 'info');
    assert.equal(getShortlistTierTone('teal'), 'info');
    assert.equal(getShortlistTierTone('purple'), 'info');
    assert.equal(getShortlistTierTone('amber'), 'warning');
    assert.equal(getShortlistTierTone('rose'), 'critical');
    assert.equal(getShortlistTierTone('slate'), 'neutral');

    assert.equal(getLoanContextTone('incoming'), 'info');
    assert.equal(getLoanContextTone('window_context'), 'info');
    assert.equal(getLoanContextTone('development_out'), 'positive');
    assert.equal(getLoanContextTone('wage_relief'), 'warning');

    assert.equal(mapLegacyColorToSemanticTone('teal'), 'info');
    assert.equal(mapLegacyColorToSemanticTone('violet'), 'info');
    assert.equal(mapLegacyColorToSemanticTone('purple'), 'info');
    assert.equal(mapLegacyColorToSemanticTone('indigo'), 'info');
    assert.equal(mapLegacyColorToSemanticTone('cyan'), 'info');
    assert.equal(mapLegacyColorToSemanticTone('orange'), 'warning');
  });

  it('R236/R248: PlayerDetailModal unifies desktop and mobile status strips on a single header StatusPillOverflow with headerPills', () => {
    const src = fs.readFileSync(
      path.join(process.cwd(), 'src/components/PlayerDetailModal.tsx'),
      'utf8',
    );
    const overflowMatches = src.match(/<StatusPillOverflow\b/g) ?? [];
    assert.equal(
      overflowMatches.length,
      1,
      'PlayerDetailModal must render a single unified StatusPillOverflow in the header',
    );
    const headerPillsRefs = src.match(/pills=\{headerPills\}/g) ?? [];
    assert.equal(
      headerPillsRefs.length,
      1,
      'PlayerDetailModal header StatusPillOverflow must render headerPills once without mobile duplication',
    );
    assert.doesNotMatch(src, DISALLOWED_HUE_RE);
  });
});
