import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLiveKnowledgeGroundingBlock,
  filterKnowledgeEntriesForGrounding,
  FM27_SECTION_KNOWLEDGE_TOPICS,
} from './knowledgeGrounding.ts';
import type { Fm27KnowledgeEntry } from '../data/fm27KnowledgeBase.ts';

test('R123: buildLiveKnowledgeGroundingBlock returns null when neither query nor live signals are present', () => {
  assert.equal(buildLiveKnowledgeGroundingBlock({}), null);
  assert.equal(buildLiveKnowledgeGroundingBlock({ userQuery: '   ' }), null);
});

test('R123: buildLiveKnowledgeGroundingBlock grounds pressing/tactical questions in verified FM27 rules within char cap', () => {
  const block = buildLiveKnowledgeGroundingBlock({
    userQuery: 'How should I set up my OOP pressing and Tracking Winger on Patch 27.1.0?',
    activeBuild: '27.1.1+2511875',
    compatibilityLevel: 'verified',
    maxEntries: 2,
    maxChars: 1100,
  });
  assert.ok(block, 'Expected non-null knowledge grounding block');
  assert.match(block, /VERIFIED FM27 KNOWLEDGE BASE/);
  assert.match(block, /developer-primary|reproducible-test/);
  assert.match(block, /verified 27\.2\.1/);
  assert.match(block, /27\.1|27\.2|Dual-Phase|Defending/i);
  assert.ok(block.length <= 1100, `Block length ${block.length} exceeded 1100 char cap`);
});

test('R123: buildLiveKnowledgeGroundingBlock activates from live save signals even without a user query', () => {
  const mentoringBlock = buildLiveKnowledgeGroundingBlock({
    signals: { hasMentoringBadInfluences: true },
    maxEntries: 1,
    maxChars: 900,
  });
  assert.ok(mentoringBlock);
  assert.match(mentoringBlock, /Mentoring/i);
  assert.ok(mentoringBlock.length <= 900);

  const contractBlock = buildLiveKnowledgeGroundingBlock({
    signals: { hasContractOrWagePressure: true },
    maxEntries: 1,
    maxChars: 900,
  });
  assert.ok(contractBlock);
  assert.match(contractBlock, /SCR|Contract|Recruitment/i);
});

test('R123: every FM27_SECTION_KNOWLEDGE_TOPICS entry resolves to a verified guide', () => {
  for (const [key, topic] of Object.entries(FM27_SECTION_KNOWLEDGE_TOPICS)) {
    const block = buildLiveKnowledgeGroundingBlock({
      userQuery: topic.query,
      maxEntries: 1,
      maxChars: 900,
    });
    assert.ok(block, `Section topic "${key}" must resolve to a Knowledge Base block`);
    assert.ok(topic.ariaLabel.length > 10);
  }
});

test('R224: unmatched queries with no active signals return null instead of fallback entries', () => {
  const block = buildLiveKnowledgeGroundingBlock({
    userQuery: 'zzzz-unmatched-xylophone-quasar',
    signals: {},
    maxEntries: 2,
    maxChars: 900,
  });
  assert.equal(block, null);
});

test('R224: hasFixtureCongestion live signal retrieves verified training-fatigue-subs guidance', () => {
  const block = buildLiveKnowledgeGroundingBlock({
    signals: { hasFixtureCongestion: true },
    activeBuild: '27.1.1+2511875',
    compatibilityLevel: 'verified',
    maxEntries: 1,
    maxChars: 900,
  });
  assert.ok(block, 'Expected congestion signal to emit verified training/fatigue guidance');
  assert.match(block, /Fixture Congestion Load, Recovery & Concussion Protocol/);
  assert.match(block, /reproducible-test/);
  assert.doesNotMatch(block, /personal-heuristic/);
});

test('R224: verified grounding excludes personal-heuristic entries by default and notes untested builds', () => {
  const heuristicOnlyQuery = buildLiveKnowledgeGroundingBlock({
    userQuery: '3-player model citizen playbook',
    activeBuild: '27.2.0+2506012',
    compatibilityLevel: 'untested',
    maxEntries: 3,
    maxChars: 900,
  });
  if (heuristicOnlyQuery) {
    assert.doesNotMatch(heuristicOnlyQuery, /personal-heuristic/);
    assert.doesNotMatch(heuristicOnlyQuery, /3-Player Mentoring Group Construction Playbook/);
  }

  const untestedBlock = buildLiveKnowledgeGroundingBlock({
    userQuery: 'dual-phase pressing',
    activeBuild: '27.2.0+2506012',
    compatibilityLevel: 'untested',
    maxEntries: 1,
    maxChars: 480,
  });
  assert.ok(untestedBlock);
  assert.match(untestedBlock, /untested/i);
  assert.ok(untestedBlock.length <= 480);
});

test('R224: filterKnowledgeEntriesForGrounding excludes entries deprecated at or before activeBuild and personal heuristics', () => {
  const mockEntries: Fm27KnowledgeEntry[] = [
    {
      id: 'active-entry',
      title: 'Active Rule',
      category: 'Match Engine & Patch Notes',
      patchVerified: 'FM27 27.1.1',
      verificationTier: 'developer-primary',
      sources: [
        { label: 'SI', url: 'https://www.footballmanager.com/', retrievedAt: '2026-12-14' },
      ],
      verifiedDate: '2026-12-14',
      introducedInBuild: '27.0.0',
      lastVerifiedBuild: '27.1.1',
      status: 'active',
      summary: 'Active summary',
      keyFacts: ['Active fact'],
      tags: ['test'],
    },
    {
      id: 'deprecated-entry',
      title: 'Old 27.0 Rule',
      category: 'Match Engine & Patch Notes',
      patchVerified: 'FM27 27.0.1',
      verificationTier: 'developer-primary',
      sources: [
        { label: 'SI', url: 'https://www.footballmanager.com/', retrievedAt: '2026-11-01' },
      ],
      verifiedDate: '2026-11-01',
      introducedInBuild: '27.0.0',
      lastVerifiedBuild: '27.0.1',
      status: 'superseded',
      deprecatedInBuild: '27.1.0',
      supersededById: 'active-entry',
      summary: 'Deprecated summary',
      keyFacts: ['Deprecated fact'],
      tags: ['test'],
    },
    {
      id: 'heuristic-entry',
      title: 'Personal Rule',
      category: 'Training & Fatigue',
      patchVerified: 'FM27 27.1.1',
      verificationTier: 'personal-heuristic',
      sources: [
        {
          label: 'Hub',
          url: 'https://github.com/bd94fd/fm27-command-hub',
          retrievedAt: '2026-12-14',
        },
      ],
      verifiedDate: '2026-12-14',
      introducedInBuild: '27.1.0',
      lastVerifiedBuild: '27.1.1',
      status: 'active',
      summary: 'Personal summary',
      keyFacts: ['Personal fact'],
      tags: ['test'],
    },
  ];

  const on2711 = filterKnowledgeEntriesForGrounding(mockEntries, { activeBuild: '27.1.1+2511875' });
  assert.deepEqual(
    on2711.map((e) => e.id),
    ['active-entry'],
  );

  const on2701 = filterKnowledgeEntriesForGrounding(mockEntries, { activeBuild: '27.0.1+2503222' });
  assert.deepEqual(
    on2701.map((e) => e.id),
    ['active-entry', 'deprecated-entry'],
  );

  const withHeuristics = filterKnowledgeEntriesForGrounding(mockEntries, {
    activeBuild: '27.1.1+2511875',
    allowedTiers: ['developer-primary', 'personal-heuristic'],
  });
  assert.deepEqual(
    withHeuristics.map((e) => e.id),
    ['active-entry', 'heuristic-entry'],
  );
});

test('R285: filterKnowledgeEntriesForGrounding enforces introducedInBuild on known builds and excludes non-active/deprecated entries on unknown builds', () => {
  const mockEntries: Fm27KnowledgeEntry[] = [
    {
      id: 'base-27-0',
      title: 'Base 27.0 Rule',
      category: 'Match Engine & Patch Notes',
      patchVerified: 'FM27 27.2.1',
      verificationTier: 'developer-primary',
      sources: [
        { label: 'SI', url: 'https://www.footballmanager.com/', retrievedAt: '2026-12-14' },
      ],
      verifiedDate: '2026-12-14',
      introducedInBuild: '27.0.0',
      lastVerifiedBuild: '27.2.1',
      status: 'active',
      summary: 'Base summary',
      keyFacts: ['Base fact'],
      tags: ['test'],
    },
    {
      id: 'patch-27-1-0',
      title: 'Patch 27.1.0 Rule',
      category: 'Match Engine & Patch Notes',
      patchVerified: 'FM27 27.2.1',
      verificationTier: 'developer-primary',
      sources: [
        { label: 'SI', url: 'https://www.footballmanager.com/', retrievedAt: '2026-12-14' },
      ],
      verifiedDate: '2026-12-14',
      introducedInBuild: '27.1.0',
      lastVerifiedBuild: '27.2.1',
      status: 'active',
      summary: '27.1.0 summary',
      keyFacts: ['27.1.0 fact'],
      tags: ['test'],
    },
    {
      id: 'patch-27-1-1',
      title: 'Patch 27.1.1 Rule',
      category: 'Training & Fatigue',
      patchVerified: 'FM27 27.2.1',
      verificationTier: 'reproducible-test',
      sources: [
        { label: 'SI', url: 'https://www.footballmanager.com/', retrievedAt: '2026-12-14' },
      ],
      verifiedDate: '2026-12-14',
      introducedInBuild: '27.1.1',
      lastVerifiedBuild: '27.2.1',
      status: 'active',
      summary: '27.1.1 summary',
      keyFacts: ['27.1.1 fact'],
      tags: ['test'],
    },
    {
      id: 'superseded-27-0',
      title: 'Superseded 27.0 Rule',
      category: 'Match Engine & Patch Notes',
      patchVerified: 'FM27 27.0.1',
      verificationTier: 'developer-primary',
      sources: [
        { label: 'SI', url: 'https://www.footballmanager.com/', retrievedAt: '2026-11-01' },
      ],
      verifiedDate: '2026-11-01',
      introducedInBuild: '27.0.0',
      lastVerifiedBuild: '27.0.1',
      status: 'superseded',
      deprecatedInBuild: '27.1.0',
      supersededById: 'patch-27-1-0',
      summary: 'Superseded summary',
      keyFacts: ['Superseded fact'],
      tags: ['test'],
    },
    {
      id: 'deprecated-no-build-flag',
      title: 'Deprecated Rule Without Build',
      category: 'Match Engine & Patch Notes',
      patchVerified: 'FM27 27.0.1',
      verificationTier: 'developer-primary',
      sources: [
        { label: 'SI', url: 'https://www.footballmanager.com/', retrievedAt: '2026-11-01' },
      ],
      verifiedDate: '2026-11-01',
      introducedInBuild: '27.0.0',
      lastVerifiedBuild: '27.0.1',
      status: 'deprecated',
      summary: 'Deprecated summary',
      keyFacts: ['Deprecated fact'],
      tags: ['test'],
    },
  ];

  // 27.0.1 save must exclude 27.1.0 and 27.1.1 entries, while keeping 27.0.0 entries not yet deprecated
  const on2701 = filterKnowledgeEntriesForGrounding(mockEntries, { activeBuild: '27.0.1+2503222' });
  assert.deepEqual(
    on2701.map((e) => e.id),
    ['base-27-0', 'superseded-27-0'],
  );

  // Unknown, null, empty, and unparseable builds must exclude all non-active and deprecated entries
  for (const unknownBuild of ['unknown', null, '', 'dev-preview']) {
    const filtered = filterKnowledgeEntriesForGrounding(mockEntries, { activeBuild: unknownBuild });
    assert.deepEqual(
      filtered.map((e) => e.id),
      ['base-27-0', 'patch-27-1-0', 'patch-27-1-1'],
      `Expected unknown build "${String(unknownBuild)}" to exclude non-active/deprecated entries`,
    );
  }
});

test('R285: buildLiveKnowledgeGroundingBlock flags entries when activeBuild is newer than lastVerifiedBuild', () => {
  const newerBuildBlock = buildLiveKnowledgeGroundingBlock({
    userQuery: 'dual-phase pressing',
    activeBuild: '27.3.0+2600001',
    compatibilityLevel: 'verified',
    maxEntries: 1,
    maxChars: 900,
  });
  assert.ok(newerBuildBlock, 'Expected non-null grounding block for newer build');
  assert.match(newerBuildBlock, /verified 27\.2\.1 · unconfirmed on 27\.3\.0\+2600001/);
  assert.ok(newerBuildBlock.length <= 900);
});
