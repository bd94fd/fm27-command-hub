import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { classifyPositionGroup, matchesPositionGroup } from './positionGroup';

describe('positionGroup canonical classifier', () => {
  it('classifies single-position tokens across GK, DEF, MID, and FWD', () => {
    assert.equal(classifyPositionGroup('GK'), 'GK');

    for (const defPos of [
      'DC',
      'DL',
      'DR',
      'CB',
      'LB',
      'RB',
      'WB',
      'WBL',
      'WBR',
      'WB (R)',
      'D (C)',
      'D (L)',
      'D (R)',
    ]) {
      assert.equal(classifyPositionGroup(defPos), 'DEF', `Expected DEF for ${defPos}`);
    }

    for (const fwdPos of ['ST', 'STC', 'ST (C)', 'CF', 'SC', 'F (C)', 'FWD']) {
      assert.equal(classifyPositionGroup(fwdPos), 'FWD', `Expected FWD for ${fwdPos}`);
    }

    for (const midPos of [
      'DM',
      'MC',
      'CM',
      'ML',
      'MR',
      'M (C)',
      'AMC',
      'AM (C)',
      'AML',
      'AMR',
      'LW',
      'RW',
    ]) {
      assert.equal(classifyPositionGroup(midPos), 'MID', `Expected MID for ${midPos}`);
    }
  });

  it('respects primary segment precedence on multi-position strings and falls back when primary is unknown', () => {
    assert.equal(classifyPositionGroup('DC / DM'), 'DEF');
    assert.equal(classifyPositionGroup('D/WB (R), M (R)'), 'DEF');
    assert.equal(classifyPositionGroup('AM (RL), ST (C)'), 'MID');
    assert.equal(classifyPositionGroup('D (R), ST (C)'), 'DEF');
    assert.equal(classifyPositionGroup('DM / MC'), 'MID');
    assert.equal(classifyPositionGroup('ST (C), AM (L)'), 'FWD');
    assert.equal(classifyPositionGroup('UNKNOWN / ST'), 'FWD');
  });

  it('supports wingersAsForward for wide attacking midfielders and wingers while keeping central AM as MID', () => {
    for (const wingerPos of [
      'AML',
      'AMR',
      'LW',
      'RW',
      'AM (L)',
      'AM (R)',
      'AM (RL)',
      'AM (LC)',
      'AM (RC)',
      'AMR / AML',
      'AM (RL), ST (C)',
    ]) {
      assert.equal(
        classifyPositionGroup(wingerPos, { wingersAsForward: true }),
        'FWD',
        `Expected FWD with wingersAsForward for ${wingerPos}`,
      );
    }

    assert.equal(classifyPositionGroup('AM (C)', { wingersAsForward: true }), 'MID');
    assert.equal(classifyPositionGroup('AMC', { wingersAsForward: true }), 'MID');
    assert.equal(classifyPositionGroup('MC', { wingersAsForward: true }), 'MID');
    assert.equal(classifyPositionGroup('D/WB (R), M (R)', { wingersAsForward: true }), 'DEF');
  });

  it('handles empty, whitespace, lowercase, and unrecognized inputs safely', () => {
    assert.equal(classifyPositionGroup(''), 'MID');
    assert.equal(classifyPositionGroup('   '), 'MID');
    assert.equal(classifyPositionGroup(' , / '), 'MID');
    assert.equal(classifyPositionGroup('unknown'), 'MID');
    assert.equal(classifyPositionGroup('  gk  '), 'GK');
    assert.equal(classifyPositionGroup('lb'), 'DEF');
    assert.equal(classifyPositionGroup('wb (r)'), 'DEF');
    assert.equal(classifyPositionGroup('f (c)'), 'FWD');
    assert.equal(classifyPositionGroup('am (rl)', { wingersAsForward: true }), 'FWD');
  });

  it('matchesPositionGroup handles ALL, single-position mode, and multiPosition mode', () => {
    assert.equal(matchesPositionGroup('GK', 'ALL'), true);
    assert.equal(matchesPositionGroup('', 'ALL'), true);

    assert.equal(matchesPositionGroup('D (R), ST (C)', 'DEF'), true);
    assert.equal(matchesPositionGroup('D (R), ST (C)', 'FWD'), false);

    assert.equal(matchesPositionGroup('D (R), ST (C)', 'DEF', { multiPosition: true }), true);
    assert.equal(matchesPositionGroup('D (R), ST (C)', 'FWD', { multiPosition: true }), true);
    assert.equal(matchesPositionGroup('D (R), ST (C)', 'MID', { multiPosition: true }), false);

    assert.equal(matchesPositionGroup('D/WB (R), M (R)', 'DEF', { multiPosition: true }), true);
    assert.equal(matchesPositionGroup('D/WB (R), M (R)', 'MID', { multiPosition: true }), true);
    assert.equal(matchesPositionGroup('D/WB (R), M (R)', 'FWD', { multiPosition: true }), false);

    assert.equal(matchesPositionGroup('DC / DM', 'DEF', { multiPosition: true }), true);
    assert.equal(matchesPositionGroup('DC / DM', 'MID', { multiPosition: true }), true);

    assert.equal(matchesPositionGroup('AM (RL), ST (C)', 'MID', { multiPosition: true }), true);
    assert.equal(matchesPositionGroup('AM (RL), ST (C)', 'FWD', { multiPosition: true }), true);
    assert.equal(matchesPositionGroup('AM (RL), ST (C)', 'DEF', { multiPosition: true }), false);

    assert.equal(matchesPositionGroup('LB', 'DEF', { multiPosition: true }), true);
    assert.equal(matchesPositionGroup('RB', 'DEF', { multiPosition: true }), true);

    assert.equal(matchesPositionGroup('', 'MID', { multiPosition: true }), true);
    assert.equal(matchesPositionGroup('', 'DEF', { multiPosition: true }), false);
    assert.equal(matchesPositionGroup('UNKNOWN', 'MID', { multiPosition: true }), true);
    assert.equal(matchesPositionGroup('UNKNOWN', 'FWD', { multiPosition: true }), false);
  });
});
