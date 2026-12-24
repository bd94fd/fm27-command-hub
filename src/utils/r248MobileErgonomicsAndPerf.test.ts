import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { PlayerRecord } from '../types/fm27';
import { KnowledgeBasePanel } from '../components/KnowledgeBasePanel.tsx';
import { PlayerDetailModal } from '../components/PlayerDetailModal.tsx';
import { areMobilePlayerCardPropsEqual } from '../components/mobile/MobilePlayerCard.tsx';
import { CompareTrayProvider } from '../context/CompareTrayContext.tsx';

const ROOT = process.cwd();
const readSrc = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

function makePlayer(overrides: Partial<PlayerRecord> = {}): PlayerRecord {
  return {
    id: 'p-r248',
    name: 'Samir Kovač',
    position: 'CM',
    number: 8,
    apps: '18',
    minutes: 1520,
    rating: 7.21,
    goals: 4,
    xG: 3.1,
    xGPer90: 0.18,
    assists: 6,
    xA: 4.5,
    xAPer90: 0.27,
    drbPer90: 1.4,
    prPassesPer90: 6.2,
    hdrPct: 58,
    intPer90: 2.1,
    tckPct: 79,
    personality: 'Model Citizen',
    age: 24,
    ability: 3.5,
    potential: 4.0,
    expires: '30/06/2029',
    contractExpiryMonths: 30,
    nation: 'Croatia',
    wagePw: 2400,
    status: 'Starter',
    teamSlot: 0,
    ipRole: 'Deep-Lying Playmaker',
    oopRole: 'Pressing Midfielder',
    morale: 'Superb',
    notes: '',
    attributes: {
      pace: 13,
      acceleration: 13,
      stamina: 15,
      jumpingReach: 11,
      determination: 16,
      passing: 16,
      finishing: 12,
      tackling: 14,
      firstTouch: 15,
      decisions: 15,
      workRate: 15,
      offTheBall: 14,
      marking: 13,
      positioning: 14,
      anticipation: 15,
      composure: 15,
      concentration: 14,
      crossing: 12,
      dribbling: 14,
      technique: 15,
      vision: 16,
      strength: 12,
      agility: 14,
      balance: 14,
      naturalFitness: 15,
      heading: 10,
      teamwork: 15,
      leadership: 14,
      reflexes: 5,
      handling: 5,
      aerialReach: 5,
      commandOfArea: 5,
      oneOnOnes: 5,
    },
    ...overrides,
  };
}

test('R248: TacticalWarRoom removes duplicate mobile SetPiecesAndTraining from Match Prep while keeping the Set Pieces tab', () => {
  const src = readSrc('src/components/TacticalWarRoom.tsx');
  const prepStart = src.indexOf("tacticsTablist.getPanelProps('prep')");
  const setPiecesStart = src.indexOf("tacticsTablist.getPanelProps('setpieces')");
  assert.ok(prepStart > -1 && setPiecesStart > prepStart);

  const prepSection = src.slice(prepStart, setPiecesStart);
  const setPiecesSection = src.slice(setPiecesStart);

  assert.match(prepSection, /<MatchPrepCard\b/);
  assert.doesNotMatch(
    prepSection,
    /<SetPiecesAndTraining\b/,
    'Match Prep must not mount a duplicate mobile SetPiecesAndTraining block',
  );
  assert.match(
    setPiecesSection,
    /<SetPiecesAndTraining\b/,
    'Top-level Set Pieces tab must still render SetPiecesAndTraining',
  );
});

test('R248: PlayerDetailModal renders StatusPillOverflow once in header, keeps PlayerQuickActionBar, and exposes ARIA tablist', () => {
  const player = makePlayer({ isCaptain: true, squadUnit: 'First Team' });
  const html = renderToStaticMarkup(
    React.createElement(
      CompareTrayProvider,
      null,
      React.createElement(PlayerDetailModal, {
        player,
        squadPlayers: [player],
        shortlists: [],
        onClose: () => {},
        onAddRecruitment: () => {},
        onAddToShortlist: () => {},
      }),
    ),
  );

  // ARIA tablist + 5 tabs + linked tabpanel
  assert.match(html, /role="tablist"[^>]*aria-label="Player profile sections"/);
  const tabMatches = html.match(/role="tab"/g) ?? [];
  assert.equal(tabMatches.length, 5, 'PlayerDetailModal must expose 5 ARIA tabs');
  assert.match(html, /aria-selected="true"/);
  assert.match(html, /aria-controls="player-detail-panel-overview"/);
  assert.match(html, /role="tabpanel"[^>]*id="player-detail-panel-overview"/);

  // StatusPillOverflow appears once in the header (not hidden on mobile, not duplicated in body)
  const src = readSrc('src/components/PlayerDetailModal.tsx');
  assert.equal((src.match(/<StatusPillOverflow\b/g) ?? []).length, 1);
  assert.doesNotMatch(src, /<span className="hidden sm:inline-flex">\s*<StatusPillOverflow/);
  assert.match(src, /useRovingTablist<DetailTab>/);
  assert.match(src, /<PlayerQuickActionBar\b/);
});

test('R248: KnowledgeBasePanel uses 44px IconButton close, 3-col ARIA tablist with concise labels, and collapsed Accuracy Checker below guides', () => {
  const html = renderToStaticMarkup(
    React.createElement(KnowledgeBasePanel, {
      isOpen: true,
      onClose: () => {},
      developerDiagnosticsEnabled: true,
    }),
  );

  // Close button uses 44px touch target
  assert.match(
    html,
    /<button[^>]*min-h-\[44px\][^>]*min-w-\[44px\][^>]*aria-label="Close knowledge base"/,
  );

  // Responsive ARIA tablist (wrapping mobile flex + 3-column desktop-shell grid) with concise labels
  assert.match(
    html,
    /role="tablist"[^>]*aria-label="Knowledge base sections"[^>]*class="flex flex-wrap gap-2 desktop-shell:grid desktop-shell:grid-cols-3"/,
  );
  assert.match(html, /role="tab"[^>]*>[\s\S]*?<span>Mechanics<\/span>/);
  assert.match(html, /role="tab"[^>]*>[\s\S]*?<span>Roles<\/span>/);
  assert.match(html, /role="tab"[^>]*>[\s\S]*?<span>Playbook<\/span>/);
  assert.match(html, /role="tabpanel"[^>]*id="kb-drawer-panel-mechanics"/);

  // Player reference guides appear before the closed-by-default Accuracy Checker <details>
  const ratingsGuideIdx = html.indexOf('How Ratings &amp; Scores Work');
  const checkerIdx = html.indexOf('FM27 Accuracy Checker');
  assert.ok(ratingsGuideIdx > -1 && checkerIdx > ratingsGuideIdx);
  assert.match(
    html,
    /<details class="group rounded-xl border border-sky-500\/30 bg-sky-950\/20">\s*<summary[^>]*>[\s\S]*?FM27 Accuracy Checker/,
  );
});

test('R248: SquadAnalyticsView uses useIsMobileViewport(compact) to conditionally mount only the active mobile slide', () => {
  const src = readSrc('src/components/squad/SquadAnalyticsView.tsx');
  assert.match(src, /useIsMobileViewport\('compact'\)/);
  for (const slideId of ['pitch', 'finishing', 'pressing', 'age', 'depth']) {
    assert.match(
      src,
      new RegExp(`\\(!isMobileDeck \\|\\| activeDeckTab === '${slideId}'\\)`),
      `Slide "${slideId}" must be conditionally mounted on mobile`,
    );
  }
});

test('R248: MobilePlayerCard is memoized with value-compared activeSortBadge and SquadCardsList stabilizes callbacks', () => {
  const cardSrc = readSrc('src/components/mobile/MobilePlayerCard.tsx');
  const listSrc = readSrc('src/components/squad/SquadCardsList.tsx');

  assert.match(cardSrc, /React\.memo\(MobilePlayerCardBase,\s*areMobilePlayerCardPropsEqual\)/);
  assert.match(cardSrc, /useMemo\(\s*\(\)\s*=>\s*buildPlayerCardSignals/);
  assert.match(listSrc, /const handleSelectPlayer = useCallback\(/);
  assert.match(listSrc, /const handleToggleSelectPlayer = useCallback\(/);
  assert.match(listSrc, /const activeSortBadgeById = useMemo\(/);
  assert.doesNotMatch(listSrc, /onSelect=\{\(player\) =>/);
  assert.doesNotMatch(listSrc, /onToggleSelect=\{onToggleSelect \? \(\) =>/);

  // Verify areMobilePlayerCardPropsEqual treats fresh activeSortBadge objects with same values as equal
  const player = makePlayer();
  const onSelect = () => {};
  const baseProps = {
    player,
    verdictLabel: 'Core Starter',
    verdictTone: 'emerald' as const,
    activeSortBadge: { label: 'xG/90', value: '0.18' },
    onSelect,
  };
  assert.equal(
    areMobilePlayerCardPropsEqual(baseProps, {
      ...baseProps,
      activeSortBadge: { label: 'xG/90', value: '0.18' },
    }),
    true,
  );
  assert.equal(
    areMobilePlayerCardPropsEqual(baseProps, {
      ...baseProps,
      activeSortBadge: { label: 'xG/90', value: '0.25' },
    }),
    false,
  );
});
