import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MetricInfoPopover } from '../components/MetricInfoPopover';
import {
  ANALYST_LEVEL_OPTIONS,
  getAnalystLevelOption,
  getMetricExplainer,
  METRIC_EXPLAINER_ORDER,
  METRIC_EXPLAINERS,
  shouldAutoOpenRatingsGuide,
} from './metricExplainers';
import { getTopMetaWeights, META_SCORE_PROVENANCE } from './metaScoreEngine';

const ROOT = process.cwd();
const readSrc = (relPath: string) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

test('R130: ANALYST_LEVEL_OPTIONS covers Fast Co-Pilot, Deep Analyst, and Max Synthesis with speed and plain-English descriptions', () => {
  assert.deepEqual(
    ANALYST_LEVEL_OPTIONS.map((o) => o.id),
    ['fast_lite', 'deep_high', 'max_xhigh'],
  );

  const fast = getAnalystLevelOption('fast_lite');
  const deep = getAnalystLevelOption('deep_high');
  const max = getAnalystLevelOption('max_xhigh');

  assert.match(fast.speedLabel, /6s/);
  assert.match(deep.speedLabel, /15–30s/);
  assert.equal(deep.recommended, true);
  assert.match(max.speedLabel, /35–45s/);

  for (const opt of ANALYST_LEVEL_OPTIONS) {
    assert.ok(opt.shortSummary.length >= 15);
    assert.ok(opt.detail.length >= 40);
    assert.doesNotMatch(opt.detail, /\b(?:CA|PA)\b/);
  }

  // Fallback for unexpected value returns Deep Analyst default
  assert.equal(getAnalystLevelOption('unknown' as 'deep_high').id, 'deep_high');
});

test('R130: METRIC_EXPLAINERS covers all 7 required metrics in plain English with zero raw CA/PA', () => {
  assert.deepEqual(METRIC_EXPLAINER_ORDER, [
    'meta_score',
    'club_dna_fit',
    'role_fit_vs_stars',
    'durability',
    'xg_xa_pressures',
    'cash_runway',
    'three_tier_depth',
  ]);

  for (const id of METRIC_EXPLAINER_ORDER) {
    const entry = getMetricExplainer(id);
    assert.equal(entry.id, id);
    assert.equal(METRIC_EXPLAINERS[id], entry);
    assert.ok(entry.title.length >= 4);
    assert.ok(entry.short.length >= 30);
    assert.ok(entry.howToRead.length >= 30);
    assert.doesNotMatch(entry.short, /\b(?:CA|PA)\b/);
    assert.doesNotMatch(entry.howToRead, /\b(?:CA|PA)\b/);
  }
});

test('R130: shouldAutoOpenRatingsGuide detects score/rating queries and stays closed on unrelated searches', () => {
  assert.equal(shouldAutoOpenRatingsGuide(''), false);
  assert.equal(shouldAutoOpenRatingsGuide('   '), false);
  assert.equal(shouldAutoOpenRatingsGuide('meta score'), true);
  assert.equal(shouldAutoOpenRatingsGuide('how does cash runway work'), true);
  assert.equal(shouldAutoOpenRatingsGuide('durability'), true);
  assert.equal(shouldAutoOpenRatingsGuide('role fit vs stars'), true);
  assert.equal(shouldAutoOpenRatingsGuide('xg pressures'), true);
  assert.equal(shouldAutoOpenRatingsGuide('corner routine far post'), false);
});

test('R130: AnalystLevelPicker, tappable ? MetricInfoPopover, and Knowledge Base guide are wired across the app', () => {
  const autoSync = readSrc('src/components/AutoSyncWorkspace.tsx');
  const kb = readSrc('src/components/KnowledgeBasePanel.tsx');
  const finances = readSrc('src/components/analyst/HubFinancesPanel.tsx');
  const depth = readSrc('src/components/squad/SquadDepthVerdictCard.tsx');
  const finishing = readSrc('src/components/charts/FinishingDumbbellChart.tsx');
  const pressing = readSrc('src/components/charts/PressingLeadersCard.tsx');
  const mobileStrip = readSrc('src/components/PlayerModalMobileStrip.tsx');
  const overview = readSrc('src/components/player-detail/OverviewTab.tsx');
  const metaBadge = readSrc('src/components/meta/MetaRatingBadge.tsx');

  // Clear Analyst level picker replaces bare select
  assert.match(autoSync, /<AnalystLevelPicker\b/);
  assert.doesNotMatch(autoSync, /<select[\s\S]*aria-label="Analyst Reasoning Depth"/);

  // All 7 metric explainers wired
  assert.match(metaBadge, /HelpCircle/);
  assert.match(mobileStrip, /metricId="club_dna_fit"/);
  assert.match(mobileStrip, /metricId="role_fit_vs_stars"/);
  assert.match(mobileStrip, /metricId="durability"/);
  assert.match(overview, /metricId="durability"/);
  assert.match(overview, /metricId="club_dna_fit"/);
  assert.match(finishing, /metricId="xg_xa_pressures"/);
  assert.match(pressing, /metricId="xg_xa_pressures"/);
  assert.match(finances, /metricId="cash_runway"/);
  assert.match(depth, /metricId="three_tier_depth"/);

  // Single "How Ratings & Scores Work" reference card inside Knowledge Base
  assert.match(kb, /How Ratings &amp; Scores Work/);
  assert.match(kb, /METRIC_EXPLAINER_ORDER\.map/);
  assert.match(kb, /ANALYST_LEVEL_OPTIONS\.map/);
});

test('R274: METRIC_EXPLAINERS.meta_score matches metaScoreEngine top-5 outfield weights and exposes provenance with zero raw CA/PA', () => {
  const entry = METRIC_EXPLAINERS.meta_score;
  const topFiveLabels = getTopMetaWeights(false, 5).map((item) => item.label);

  for (const label of topFiveLabels) {
    assert.ok(
      entry.short.toLowerCase().includes(label),
      `Expected METRIC_EXPLAINERS.meta_score.short to include top weight "${label}"`,
    );
  }
  assert.doesNotMatch(entry.short, /\bstamina\b|\banticipation\b/i);
  assert.doesNotMatch(entry.short, /\bheuristic\b|\bheadroom\b/i);
  assert.match(entry.short, /ceiling/i);
  assert.equal(entry.verificationTier, META_SCORE_PROVENANCE.metaWeights.verificationTier);
  assert.ok(entry.patchNote && entry.patchNote.includes('Personal Heuristic'));
  assert.doesNotMatch(entry.patchNote, /\b(?:CA|PA)\b/);

  const metaBadge = readSrc('src/components/meta/MetaRatingBadge.tsx');
  const kb = readSrc('src/components/KnowledgeBasePanel.tsx');
  const popover = readSrc('src/components/MetricInfoPopover.tsx');

  assert.match(metaBadge, /getTopMetaWeights/);
  assert.match(metaBadge, /META_SCORE_PROVENANCE/);
  assert.doesNotMatch(metaBadge, /OUTSIDE_TOP_WEIGHTS/);
  assert.match(kb, /item\.verificationTier/);
  assert.match(kb, /item\.patchNote/);
  assert.match(popover, /entry\.verificationTier/);
  assert.match(popover, /entry\.patchNote/);
});

test('R330: MetricInfoPopover enforces 44x44px mobile touch target on Explain Cash Runway trigger', () => {
  const popover = readSrc('src/components/MetricInfoPopover.tsx');
  assert.match(popover, /min-h-\[44px\]\s+min-w-\[44px\]/);

  const html = renderToStaticMarkup(
    React.createElement(MetricInfoPopover, { metricId: 'cash_runway' }),
  );
  assert.match(html, /aria-label="Explain Cash Runway"/);
  assert.match(html, /min-h-\[44px\]\s+min-w-\[44px\]/);
});
