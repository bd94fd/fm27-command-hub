import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLiveKnowledgeGroundingBlock,
  FM27_SECTION_KNOWLEDGE_TOPICS,
} from './knowledgeGrounding.ts';

test('R123: buildLiveKnowledgeGroundingBlock returns null when neither query nor live signals are present', () => {
  assert.equal(buildLiveKnowledgeGroundingBlock({}), null);
  assert.equal(buildLiveKnowledgeGroundingBlock({ userQuery: '   ' }), null);
});

test('R123: buildLiveKnowledgeGroundingBlock grounds pressing/tactical questions in verified FM27 rules within char cap', () => {
  const block = buildLiveKnowledgeGroundingBlock({
    userQuery: 'How should I set up my OOP pressing and Tracking Winger on Patch 27.1.0?',
    maxEntries: 2,
    maxChars: 1100,
  });
  assert.ok(block, 'Expected non-null knowledge grounding block');
  assert.match(block, /VERIFIED FM27 KNOWLEDGE BASE/);
  assert.match(block, /27\.1\.0|Dual-Phase|Defending/i);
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
