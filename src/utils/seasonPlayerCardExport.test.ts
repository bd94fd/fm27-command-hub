/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type {
  GradedLoanedOutPlayer,
  GradedSquadPlayer,
  SeasonAwardCard,
} from './seasonRecapAwards';
import {
  SEASON_PLAYER_CARD_HEIGHT,
  SEASON_PLAYER_CARD_WIDTH,
  buildSeasonPlayerCardModel,
  drawSeasonPlayerCard,
  exportSeasonPlayerCardPng,
  wrapCanvasText,
} from './seasonPlayerCardExport';

function makeSquadPlayer(overrides: Partial<GradedSquadPlayer> = {}): GradedSquadPlayer {
  return {
    id: 'p-9',
    uid: 9,
    name: 'Jamie Tartt',
    position: 'ST (C)',
    positionGroup: 'FWD',
    age: 24,
    score: 94,
    grade: 'S',
    rating: 7.55,
    minutes: 3120,
    appearances: '36(2)',
    goals: 24,
    assists: 9,
    xG: 20.4,
    abilityStars: 4.5,
    potentialStars: 5.0,
    onLoan: false,
    rationale: 'Benchmark campaign leading the line with 24 goals and 9 assists across 3,120m.',
    ...overrides,
  };
}

function makeLoanee(overrides: Partial<GradedLoanedOutPlayer> = {}): GradedLoanedOutPlayer {
  return {
    uid: 901,
    name: 'Moe Bumbercatch',
    position: 'M (C)',
    positionGroup: 'MID',
    age: 20,
    loanClub: 'Watford',
    loanEnd: '30/06/2027',
    loanMonthsLeft: 1,
    score: 82,
    grade: 'A',
    rating: 7.28,
    appearances: '28',
    minutes: 2400,
    goals: 5,
    assists: 8,
    abilityStars: 3.5,
    potentialStars: 4.5,
    rationale: 'Consistent midfield starter on loan at Watford with strong creative output.',
    ...overrides,
  };
}

function makeAwards(): SeasonAwardCard[] {
  return [
    {
      id: 'pots',
      title: 'Player of the Season',
      winnerName: 'Jamie Tartt',
      position: 'ST (C)',
      statHighlight: '7.55 Avg Rating',
      rationale: 'Highest average rating in the squad.',
      playerId: 'p-9',
    },
    {
      id: 'top_scorer',
      title: 'Top Scorer',
      winnerName: 'Jamie Tartt',
      position: 'ST (C)',
      statHighlight: '24 goals',
      rationale: 'Led the club in competitive goals.',
      playerId: 'p-9',
    },
  ];
}

function createMockCanvasContext() {
  const fillTexts: Array<{ text: string; x: number; y: number; maxWidth?: number }> = [];
  const calls: string[] = [];
  const ctx = new Proxy(
    {},
    {
      get(_t, prop: string) {
        if (prop === 'createLinearGradient') {
          return () => ({ addColorStop: () => undefined });
        }
        if (prop === 'fillText') {
          return (text: string, x: number, y: number, maxWidth?: number) => {
            calls.push('fillText');
            fillTexts.push({ text, x, y, maxWidth });
          };
        }
        return () => {
          calls.push(prop);
          return undefined;
        };
      },
      set(_t, prop: string) {
        calls.push(`set:${prop}`);
        return true;
      },
    },
  ) as unknown as CanvasRenderingContext2D;
  return { ctx, fillTexts, calls };
}

describe('seasonPlayerCardExport (R884)', () => {
  test('buildSeasonPlayerCardModel derives normalized player slugs with safe fallback', () => {
    const buildSlug = (name: string) =>
      buildSeasonPlayerCardModel({
        clubName: 'AFC Richmond',
        saveDate: '30/05/2027',
        scope: 'squad',
        player: makeSquadPlayer({ name }),
      }).slug;
    assert.equal(buildSlug('René Vanden Borre'), 'ren-vanden-borre');
    assert.equal(buildSlug('Jamie Tartt'), 'jamie-tartt');
    assert.equal(buildSlug('   '), 'fm27-player');
    assert.equal(buildSlug('★★★'), 'fm27-player');
  });

  test('wrapCanvasText splits prose deterministically and truncates overflow with ellipsis', () => {
    assert.deepEqual(wrapCanvasText('   ', 40, 3), []);
    assert.deepEqual(wrapCanvasText('Short rationale', 40, 3), ['Short rationale']);
    const wrapped = wrapCanvasText(
      'One two three four five six seven eight nine ten eleven twelve thirteen fourteen',
      20,
      2,
    );
    assert.equal(wrapped.length, 2);
    assert.ok(wrapped[1].endsWith('…'));

    const longWord = wrapCanvasText('Supercalifragilisticexpialidocious rest', 10, 2);
    assert.equal(longWord.length, 2);
    assert.ok(longWord[0].endsWith('…'));
  });

  test('builds deterministic active squad card model with awards, Best XI, xG, and zero raw CA/PA', () => {
    assert.equal(SEASON_PLAYER_CARD_WIDTH, 800);
    assert.equal(SEASON_PLAYER_CARD_HEIGHT, 540);

    const model = buildSeasonPlayerCardModel({
      clubName: 'AFC Richmond',
      saveDate: '2027-05-24',
      scope: 'squad',
      player: makeSquadPlayer(),
      awards: makeAwards(),
      bestXiFormation: '4-2-3-1',
    });

    assert.equal(model.title, 'FM27 COMMAND HUB · SEASON RECAP CARD');
    assert.match(model.clubLine, /^AFC Richmond · /);
    assert.equal(model.name, 'Jamie Tartt');
    assert.equal(model.position, 'ST (C)');
    assert.equal(model.ageLabel, 'Age 24');
    assert.equal(model.scopeLabel, 'ACTIVE SQUAD');
    assert.equal(model.starLine, '4.5★ / 5.0★ Pot');
    assert.equal(model.grade, 'S');
    assert.equal(model.score, 94);
    assert.equal(model.scoreLabel, '94/100');
    assert.equal(model.awardsLine, 'Player of the Season · Top Scorer');
    assert.equal(model.bestXiLabel, 'Best XI (4-2-3-1)');
    assert.equal(model.loanLine, null);
    assert.equal(model.slug, 'jamie-tartt');
    assert.equal(model.isDemoMode, false);

    assert.deepEqual(
      model.stats.map((s) => `${s.label}:${s.value}`),
      ['Avg Rating:7.55', 'Apps:36(2)', 'Mins:3,120m', 'Goals:24', 'Assists:9', 'xG:20.40'],
    );
    assert.doesNotMatch(JSON.stringify(model), /\b(?:CA|PA)\b/);
  });

  test('builds loaned-out card model with loan club, end date, and no Best XI or club awards', () => {
    const model = buildSeasonPlayerCardModel({
      clubName: 'AFC Richmond',
      saveDate: '2027-05-24',
      scope: 'loaned_out',
      player: makeLoanee(),
      awards: makeAwards(),
      bestXiFormation: '4-3-3 DM Wide',
    });

    assert.equal(model.scopeLabel, 'LOANED OUT');
    assert.equal(model.loanLine, 'On Loan at Watford · Ends 2027-06-30');
    assert.equal(model.awardsLine, null);
    assert.equal(model.bestXiLabel, null);
    assert.equal(model.stats[5]?.label, 'Loan End');
    assert.equal(model.stats[5]?.value, '2027-06-30');

    const missingMetaLoanee = buildSeasonPlayerCardModel({
      clubName: '  ',
      saveDate: '',
      scope: 'loaned_out',
      player: makeLoanee({
        age: null,
        rating: null,
        appearances: '',
        loanClub: null,
        loanEnd: null,
        grade: 'C',
        score: 58,
      }),
    });
    assert.equal(missingMetaLoanee.clubLine, 'Club');
    assert.equal(missingMetaLoanee.ageLabel, 'Age --');
    assert.equal(missingMetaLoanee.loanLine, 'On Loan at Loan Club');
    assert.equal(missingMetaLoanee.stats[0]?.value, '--');
    assert.equal(missingMetaLoanee.stats[1]?.value, '--');
    assert.equal(missingMetaLoanee.stats[5]?.value, '--');
  });

  test('marks loan-in active squad players and demo mode sample branding', () => {
    const demoModel = buildSeasonPlayerCardModel({
      clubName: 'Demo FC',
      saveDate: '2027-05-24',
      scope: 'squad',
      player: makeSquadPlayer({ onLoan: true, grade: 'B', score: 72, rating: 6.9 }),
      isDemoMode: true,
    });

    assert.equal(demoModel.isDemoMode, true);
    assert.equal(demoModel.scopeLabel, 'ACTIVE SQUAD · LOAN IN');
    assert.equal(demoModel.title, 'FM27 COMMAND HUB · DEMO SAMPLE CLUB · SEASON RECAP CARD');
    assert.match(demoModel.footerLine, /Demo Mode.*Sample club data/i);
  });

  test('drawSeasonPlayerCard renders all grade tiers and metadata onto 2D context', () => {
    for (const grade of ['S', 'B', 'C', 'D'] as const) {
      const { ctx, fillTexts, calls } = createMockCanvasContext();
      const model = buildSeasonPlayerCardModel({
        clubName: 'AFC Richmond',
        saveDate: '2027-05-24',
        scope: 'squad',
        player: makeSquadPlayer({ grade, score: grade === 'D' ? 40 : 80 }),
        awards: grade === 'S' ? makeAwards() : [],
        bestXiFormation: grade === 'S' ? '4-3-3 DM Wide' : null,
      });
      drawSeasonPlayerCard(ctx, model);
      assert.ok(calls.includes('fillRect'));
      assert.ok(calls.includes('strokeRect'));
      assert.ok(fillTexts.some((t) => t.text === 'Jamie Tartt'));
      assert.ok(fillTexts.some((t) => t.text === `Grade ${grade}`));
    }
  });

  test('exportSeasonPlayerCardPng downloads <slug>-season-recap.png and fm27-demo- prefix in demo mode', () => {
    const { ctx } = createMockCanvasContext();
    const downloads: Array<{ download: string; href: string }> = [];
    const doc = {
      createElement: (tag: string) => {
        if (tag === 'canvas') {
          return {
            width: 0,
            height: 0,
            getContext: () => ctx,
            toDataURL: () => 'data:image/png;base64,seasoncard',
          };
        }
        const link = {
          download: '',
          href: '',
          click: () => downloads.push({ download: link.download, href: link.href }),
        };
        return link;
      },
    } as unknown as Document;

    const standardModel = buildSeasonPlayerCardModel({
      clubName: 'AFC Richmond',
      saveDate: '2027-05-24',
      scope: 'squad',
      player: makeSquadPlayer(),
    });
    assert.equal(exportSeasonPlayerCardPng(standardModel, doc), true);
    assert.equal(downloads[0]?.download, 'jamie-tartt-season-recap.png');
    assert.equal(downloads[0]?.href, 'data:image/png;base64,seasoncard');

    const demoModel = buildSeasonPlayerCardModel({
      clubName: 'AFC Richmond',
      saveDate: '2027-05-24',
      scope: 'loaned_out',
      player: makeLoanee(),
      isDemoMode: true,
    });
    assert.equal(exportSeasonPlayerCardPng(demoModel, doc), true);
    assert.equal(downloads[1]?.download, 'fm27-demo-moe-bumbercatch-season-recap.png');
  });

  test('exportSeasonPlayerCardPng returns false cleanly when document, context, or toDataURL fails', () => {
    const model = buildSeasonPlayerCardModel({
      clubName: 'AFC Richmond',
      saveDate: '2027-05-24',
      scope: 'squad',
      player: makeSquadPlayer(),
    });

    assert.equal(exportSeasonPlayerCardPng(model, undefined), false);

    const noCtxDoc = {
      createElement: () => ({ width: 0, height: 0, getContext: () => null }),
    } as unknown as Document;
    assert.equal(exportSeasonPlayerCardPng(model, noCtxDoc), false);

    const { ctx } = createMockCanvasContext();
    const throwingDoc = {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => ctx,
        toDataURL: () => {
          throw new Error('SecurityError');
        },
      }),
    } as unknown as Document;
    assert.equal(exportSeasonPlayerCardPng(model, throwingDoc), false);

    const invalidUrlDoc = {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => ctx,
        toDataURL: () => 'data:,',
      }),
    } as unknown as Document;
    assert.equal(exportSeasonPlayerCardPng(model, invalidUrlDoc), false);
  });
});
