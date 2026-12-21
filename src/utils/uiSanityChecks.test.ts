import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertFormattingContract,
  assertNoBrokenTokens,
  auditLoadedSaveScreens,
  auditScreenText,
} from './uiSanityChecks';

test('assertNoBrokenTokens passes clean FM27 football copy', () => {
  const res = assertNoBrokenTokens('KVV Zelzate · 1st in League · £12.4K/wk · 24 players');
  assert.equal(res.pass, true);
});

test('assertNoBrokenTokens flags NaN, undefined, and Invalid Date', () => {
  assert.equal(assertNoBrokenTokens('Wage bill: £NaN/wk').pass, false);
  assert.equal(assertNoBrokenTokens('Next match: undefined').pass, false);
  assert.equal(assertNoBrokenTokens('Contract expires: Invalid Date').pass, false);
  assert.equal(assertNoBrokenTokens('Payload: [object Object]').pass, false);
});

test('auditScreenText catches empty screens, raw CA/PA, and retired FM24 roles', () => {
  const empty = auditScreenText('Squad', 'Loading');
  assert.equal(empty.length, 1);
  assert.equal(empty[0].rule, 'empty-screen');

  const leaky = auditScreenText(
    'Player Detail',
    'KVV Zelzate striker profile with CA: 132 and recommended Mezzala role in midfield.',
  );
  assert.equal(
    leaky.some((i) => i.rule === 'raw-ca-pa'),
    true,
  );
  assert.equal(
    leaky.some((i) => i.rule === 'retired-fm24-role'),
    true,
  );
});

test('auditLoadedSaveScreens checks cross-tab club coherence', () => {
  const clean = auditLoadedSaveScreens(
    [
      {
        screen: 'Hub & Analyst',
        text: 'KVV Zelzate Command Hub · Bank Balance £142K · Wage Bill £11.2K/wk · Next Match',
      },
      {
        screen: 'Squad',
        text: 'KVV Zelzate First Team · 25 players · Average Rating 7.12 · Top Scorer',
      },
    ],
    'KVV Zelzate',
  );
  assert.equal(clean.length, 0);

  const missingClub = auditLoadedSaveScreens(
    [
      {
        screen: 'Hub & Analyst',
        text: 'Generic Club Command Hub · Bank Balance £142K · Wage Bill £11.2K/wk · Next Match',
      },
    ],
    'KVV Zelzate',
  );
  assert.equal(missingClub.length, 1);
  assert.equal(missingClub[0].rule, 'cross-tab-coherence');
});

test('assertFormattingContract passes canonical copy and flags violations', () => {
  assert.equal(
    assertFormattingContract('Club Command Hub · EUR € · €248K/wk · €300M cap · Rating --').pass,
    true,
  );
  assert.equal(
    assertFormattingContract('Club Command Hub · USD $ · $248K/wk · $300M cap · Rating --').pass,
    true,
  );
  assert.equal(assertFormattingContract('Balance €12.4M · Wage bill £140K/wk').pass, false);
  assert.equal(assertFormattingContract('Balance £12.4M · Wage bill $140K/wk').pass, false);
  assert.equal(assertFormattingContract('Balance €12.4M · Wage bill $140K/wk').pass, false);
  assert.equal(assertFormattingContract('Payroll: £10,257 / £10,203 p/w (-£54 p/w)').pass, false);
  assert.equal(assertFormattingContract('Market value: Not for sale (£300m cap)').pass, false);
  assert.equal(assertFormattingContract('Percentile rank: N/A for this player').pass, false);

  const issues = auditScreenText(
    'Recruitment',
    'Club Recruitment Hub · Balance €12.4M · Player wage £15K/wk · Shortlist',
  );
  assert.equal(
    issues.some((i) => i.rule === 'formatting-contract'),
    true,
  );
});
