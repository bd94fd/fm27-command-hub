import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSeasonStoryHighlights } from './seasonStoryHighlights';

test('buildSeasonStoryHighlights computes cash, position, PPG, and player movers (R76)', () => {
  const story = buildSeasonStoryHighlights(
    {
      dateLabel: '01/09/2026',
      balanceAmount: 100000,
      leaguePosition: 6,
      ppg: 1.5,
      players: [
        { name: 'Quinten Boudry', rating: 6.8 },
        { name: 'Timo De Smet', rating: 7.2 },
      ],
    },
    {
      dateLabel: '01/01/2027',
      balanceAmount: 145000,
      leaguePosition: 2,
      ppg: 2.15,
      players: [
        { name: 'Quinten Boudry', rating: 7.35 },
        { name: 'Timo De Smet', rating: 6.75 },
      ],
    },
  );

  assert.ok(story);
  assert.equal(story.spanLabel, '01/09/2026 → 01/01/2027');
  assert.equal(story.cashTrendLabel, '+£45K cash');
  assert.equal(story.positionSwingLabel, '#6 → #2 (+4)');
  assert.equal(story.ppgSwingLabel, 'PPG 1.50 → 2.15 (+0.65)');
  assert.equal(story.topRiserLabel, 'Quinten Boudry (+0.55)');
  assert.equal(story.topFallerLabel, 'Timo De Smet (-0.45)');
});

test('buildSeasonStoryHighlights returns null without two snapshots (zero fake data)', () => {
  assert.equal(buildSeasonStoryHighlights(null, null), null);
});
