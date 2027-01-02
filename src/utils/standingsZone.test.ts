import assert from 'node:assert/strict';
import test from 'node:test';
import type { CompetitionRegistrationRules } from '../types/fmSave';
import { getZoneBorderClass, resolveStandingsZone } from './standingsZone';

test('R983: getZoneBorderClass returns canonical Tailwind border classes for all standings zones', () => {
  assert.equal(getZoneBorderClass('promotion'), 'border-l-2 border-l-emerald-500');
  assert.equal(getZoneBorderClass('playoff'), 'border-l-2 border-l-amber-500');
  assert.equal(getZoneBorderClass('relegation'), 'border-l-2 border-l-rose-500');
  assert.equal(getZoneBorderClass('none'), '');

  assert.equal(getZoneBorderClass('promotion', true), 'border-l-2 border-l-emerald-500');
  assert.equal(getZoneBorderClass('playoff', true), 'border-l-2 border-l-amber-500');
  assert.equal(getZoneBorderClass('relegation', true), 'border-l-2 border-l-rose-500');
  assert.equal(getZoneBorderClass('none', true), 'border-l-2 border-l-transparent');
});

test('resolveStandingsZone classifies promotion, playoff, relegation, and neutral positions', () => {
  const rules: CompetitionRegistrationRules = {
    maxSquadSize: 25,
    minHomegrownClub: 4,
    minHomegrownNation: 8,
    maxForeignPlayers: null,
    u21Exempt: true,
    matchdaySubsLimit: 5,
    promotionPlaces: 2,
    playoffPlaces: 4,
    relegationPlaces: 3,
  };
  assert.equal(resolveStandingsZone(1, 20, rules), 'promotion');
  assert.equal(resolveStandingsZone(2, 20, rules), 'promotion');
  assert.equal(resolveStandingsZone(3, 20, rules), 'playoff');
  assert.equal(resolveStandingsZone(6, 20, rules), 'playoff');
  assert.equal(resolveStandingsZone(10, 20, rules), 'none');
  assert.equal(resolveStandingsZone(18, 20, rules), 'relegation');
  assert.equal(resolveStandingsZone(20, 20, rules), 'relegation');
  assert.equal(resolveStandingsZone(0, 20, rules), 'none');
  assert.equal(resolveStandingsZone(1, 20, null), 'none');
});
