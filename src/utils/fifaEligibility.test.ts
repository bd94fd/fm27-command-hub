import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ADULT_AGE,
  EU_MINOR_AGE,
  computeEighteenthBirthdayIso,
  computeExactAgeOnDate,
  evaluateTargetEligibility,
  formatJoinDateLabel,
  formatPassportFilterLabel,
  getTargetNationalities,
  hasEuEeaPassport,
  isDomesticTarget,
  isEuEeaNation,
  isSameNation,
  isWorkPermitFreeForClub,
  matchesPassportFilter,
  needsNoWorkPermit,
  normalizeNationName,
  normalizePassportFilter,
} from './fifaEligibility';

test('nation normalization and EU/EEA + work-permit-free lookups handle aliases and case', () => {
  assert.equal(ADULT_AGE, 18);
  assert.equal(EU_MINOR_AGE, 16);
  assert.equal(normalizeNationName('  Republic of Ireland '), 'ireland');
  assert.equal(normalizeNationName('Holland'), 'netherlands');
  assert.equal(normalizeNationName('Czech Republic'), 'czechia');
  assert.equal(normalizeNationName(null), '');

  assert.equal(isSameNation('England', '  england '), true);
  assert.equal(isSameNation('England', 'Scotland'), false);
  assert.equal(isSameNation('', 'England'), false);

  assert.equal(isEuEeaNation('Spain'), true);
  assert.equal(isEuEeaNation('Norway'), true);
  assert.equal(isEuEeaNation('Switzerland'), true);
  assert.equal(isEuEeaNation('England'), false);
  assert.equal(isEuEeaNation('Brazil'), false);

  // UK club treats UK home nations + Ireland as work-permit-free
  assert.equal(isWorkPermitFreeForClub('Scotland', 'England'), true);
  assert.equal(isWorkPermitFreeForClub('Ireland', 'England'), true);
  assert.equal(isWorkPermitFreeForClub('France', 'England'), false);

  // EU/EEA club treats EU/EEA nations as work-permit-free
  assert.equal(isWorkPermitFreeForClub('Germany', 'Spain'), true);
  assert.equal(isWorkPermitFreeForClub('Brazil', 'Spain'), false);

  // Non-EU/UK club treats domestic nation only as work-permit-free
  assert.equal(isWorkPermitFreeForClub('Brazil', 'Brazil'), true);
  assert.equal(isWorkPermitFreeForClub('Argentina', 'Brazil'), false);
  assert.equal(isWorkPermitFreeForClub('Brazil', null), false);
});

test('dual-nationality helpers deduplicate and match domestic, EU/EEA, and work-permit-free passports', () => {
  assert.deepEqual(getTargetNationalities({ nationality: 'Brazil', secondNationality: 'Italy' }), [
    'Brazil',
    'Italy',
  ]);
  assert.deepEqual(getTargetNationalities({ nationality: 'Brazil', secondNationality: 'brazil' }), [
    'Brazil',
  ]);
  assert.deepEqual(getTargetNationalities({ nationality: '  ', secondNationality: null }), []);

  const dualTarget = { nationality: 'Brazil', secondNationality: 'Italy' };
  assert.equal(hasEuEeaPassport(dualTarget), true);
  assert.equal(isDomesticTarget(dualTarget, 'Italy'), true);
  assert.equal(isDomesticTarget(dualTarget, 'England'), false);
  assert.equal(needsNoWorkPermit(dualTarget, 'Spain'), true);
  assert.equal(needsNoWorkPermit(dualTarget, 'England'), false);

  const ukDual = { nationality: 'Nigeria', secondNationality: 'England' };
  assert.equal(isDomesticTarget(ukDual, 'England'), true);
  assert.equal(needsNoWorkPermit(ukDual, 'England'), true);
});

test('exact age, leap-year 18th birthday math, and join date formatting', () => {
  assert.equal(computeExactAgeOnDate('2009-03-14', '2027-03-13'), 17);
  assert.equal(computeExactAgeOnDate('2009-03-14', '2027-03-14'), 18);
  assert.equal(computeExactAgeOnDate('invalid', '2027-03-14'), null);
  assert.equal(computeExactAgeOnDate('2009-03-14', null), null);

  // Regular birthday
  assert.equal(computeEighteenthBirthdayIso('2009-03-14'), '2027-03-14');
  // Leap-year birthday (Feb 29, 2008 + 18 = 2026, not a leap year -> March 1, 2026)
  assert.equal(computeEighteenthBirthdayIso('2008-02-29'), '2026-03-01');
  assert.equal(computeEighteenthBirthdayIso('bad-date'), null);

  assert.equal(formatJoinDateLabel('2028-03-14'), '14 Mar 2028');
  assert.equal(formatJoinDateLabel('2026-03-01'), '1 Mar 2026');
  assert.equal(formatJoinDateLabel('invalid'), null);
});

test('evaluateTargetEligibility handles foreign U18 with exact birthDate, fallback integer age, EU 16+ moves, and domestic minors', () => {
  // 1. Foreign U18 with exact birthDate -> exact 18th birthday join date
  const foreignU18Exact = evaluateTargetEligibility(
    { age: 17, nationality: 'Brazil', birthDate: '2010-03-14' },
    { managedClubCountry: 'England', gameDateIso: '2026-08-15' },
  );
  assert.equal(foreignU18Exact.isBlockedForeignU18, true);
  assert.equal(foreignU18Exact.eligibleFromIso, '2028-03-14');
  assert.equal(foreignU18Exact.eligibleFromLabel, '14 Mar 2028');
  assert.equal(foreignU18Exact.shortBadgeLabel, 'Foreign U18 · Joins 14 Mar 2028');
  assert.match(foreignU18Exact.fifaMinorWarning ?? '', /FIFA Art\. 19/);
  assert.match(foreignU18Exact.fifaMinorWarning ?? '', /14 Mar 2028/);

  // 2. Foreign U18 without birthDate -> graceful fallback to integer age < 18
  const foreignU18Fallback = evaluateTargetEligibility(
    { age: 17, nationality: 'Argentina', birthDate: null },
    { managedClubCountry: 'England', gameDateIso: '2026-08-15' },
  );
  assert.equal(foreignU18Fallback.isBlockedForeignU18, true);
  assert.equal(foreignU18Fallback.eligibleFromIso, null);
  assert.equal(foreignU18Fallback.shortBadgeLabel, 'Foreign U18 · Blocked until 18');
  assert.match(
    foreignU18Fallback.fifaMinorWarning ?? '',
    /cannot transfer abroad until turning 18/i,
  );

  // 3. EU/EEA 16+ minor at an EU/EEA club moving to an EU/EEA club -> NOT blocked (FIFA Art. 19(2)(b))
  const euMinorToEuClub = evaluateTargetEligibility(
    {
      age: 16,
      nationality: 'Brazil',
      secondNationality: 'Italy',
      birthDate: '2010-01-10',
      clubCountry: 'Italy',
    },
    { managedClubCountry: 'Spain', gameDateIso: '2026-08-15' },
  );
  assert.equal(euMinorToEuClub.isBlockedForeignU18, false);
  assert.equal(euMinorToEuClub.mayMoveAsEuMinor, true);
  assert.equal(euMinorToEuClub.shortBadgeLabel, null);
  assert.equal(euMinorToEuClub.fifaMinorWarning, null);
  assert.match(euMinorToEuClub.dualPassportNote ?? '', /Italy/);

  // 4. EU/EEA 15-year-old moving to an EU/EEA club -> still blocked (under EU_MINOR_AGE 16)
  const eu15ToEuClub = evaluateTargetEligibility(
    { age: 15, nationality: 'France', birthDate: '2011-05-01' },
    { managedClubCountry: 'Spain', gameDateIso: '2026-08-15' },
  );
  assert.equal(eu15ToEuClub.isBlockedForeignU18, true);

  // 5. Post-Brexit UK club: EU/EEA 17-year-old IS still blocked until 18
  const euMinorToUkClub = evaluateTargetEligibility(
    { age: 17, nationality: 'France', birthDate: '2009-10-05' },
    { managedClubCountry: 'England', gameDateIso: '2026-08-15' },
  );
  assert.equal(euMinorToUkClub.isBlockedForeignU18, true);
  assert.equal(euMinorToUkClub.shortBadgeLabel, 'Foreign U18 · Joins 5 Oct 2027');

  // 6. Domestic 16-year-old -> NOT blocked
  const domesticMinor = evaluateTargetEligibility(
    { age: 16, nationality: 'England', birthDate: '2010-04-01' },
    { managedClubCountry: 'England', gameDateIso: '2026-08-15' },
  );
  assert.equal(domesticMinor.isBlockedForeignU18, false);
  assert.equal(domesticMinor.isDomestic, true);

  // 7. Unknown managedClubCountry -> cannot confirm international transfer, so not blocked
  const noClubCountry = evaluateTargetEligibility(
    { age: 17, nationality: 'Brazil', birthDate: '2009-10-05' },
    { managedClubCountry: null, gameDateIso: '2026-08-15' },
  );
  assert.equal(noClubCountry.isForeignMinor, false);
  assert.equal(noClubCountry.isBlockedForeignU18, false);

  // 8. Already 18 on gameDateIso -> NOT blocked
  const adult = evaluateTargetEligibility(
    { age: 18, nationality: 'Brazil', birthDate: '2008-08-15' },
    { managedClubCountry: 'England', gameDateIso: '2026-08-15' },
  );
  assert.equal(adult.isBlockedForeignU18, false);
});

test('R658: evaluateTargetEligibility does not block undecoded U18 nationalities and fixes dual-passport note precedence', () => {
  for (const blankNat of ['', '--', 'Unknown']) {
    const res = evaluateTargetEligibility(
      { age: 17, nationality: blankNat, birthDate: null },
      { managedClubCountry: 'England', gameDateIso: '2026-08-15' },
    );
    assert.equal(res.nationalities.length, 0, `nationality=${blankNat}`);
    assert.equal(res.isForeignMinor, false, `nationality=${blankNat}`);
    assert.equal(res.isBlockedForeignU18, false, `nationality=${blankNat}`);
    assert.equal(res.fifaMinorWarning, null, `nationality=${blankNat}`);
  }

  // Primary EU/EEA nationality + secondary EU/EEA nationality at EU club -> no redundant dualPassportNote
  const euDualMinor = evaluateTargetEligibility(
    {
      age: 17,
      nationality: 'France',
      secondNationality: 'Spain',
      birthDate: '2009-05-01',
      clubCountry: 'France',
    },
    { managedClubCountry: 'Germany', gameDateIso: '2026-08-15' },
  );
  assert.equal(euDualMinor.mayMoveAsEuMinor, true);
  assert.equal(euDualMinor.dualPassportNote, null);

  // Brazil + Ireland at English club -> club-specific work-permit-free note wins over generic EU/EEA note
  const ctaDual = evaluateTargetEligibility(
    { age: 21, nationality: 'Brazil', secondNationality: 'Ireland' },
    { managedClubCountry: 'England', gameDateIso: '2026-08-15' },
  );
  assert.equal(ctaDual.dualPassportNote, 'Work-permit free via Ireland dual passport');
});

test('passport filter normalization, labels, and matching cover all 5 modes', () => {
  assert.equal(normalizePassportFilter('DOMESTIC'), 'DOMESTIC');
  assert.equal(normalizePassportFilter('EU_EEA'), 'EU_EEA');
  assert.equal(normalizePassportFilter('NON_EU'), 'NON_EU');
  assert.equal(normalizePassportFilter('NO_WORK_PERMIT'), 'NO_WORK_PERMIT');
  assert.equal(normalizePassportFilter('UNKNOWN'), 'ALL');

  assert.equal(formatPassportFilterLabel('ALL'), 'All Passports');
  assert.equal(formatPassportFilterLabel('DOMESTIC'), 'Domestic');
  assert.equal(formatPassportFilterLabel('EU_EEA'), 'EU / EEA');
  assert.equal(formatPassportFilterLabel('NON_EU'), 'Non-EU');
  assert.equal(formatPassportFilterLabel('NO_WORK_PERMIT'), 'No Work Permit');

  const englandCtx = { managedClubCountry: 'England', gameDateIso: '2026-08-15' };
  const dualBrIt = evaluateTargetEligibility(
    { age: 21, nationality: 'Brazil', secondNationality: 'Italy' },
    englandCtx,
  );
  const domesticEng = evaluateTargetEligibility({ age: 21, nationality: 'England' }, englandCtx);
  const nonEuArg = evaluateTargetEligibility({ age: 21, nationality: 'Argentina' }, englandCtx);
  const ireland = evaluateTargetEligibility({ age: 21, nationality: 'Ireland' }, englandCtx);

  assert.equal(matchesPassportFilter(dualBrIt, 'ALL'), true);
  assert.equal(matchesPassportFilter(dualBrIt, 'EU_EEA'), true);
  assert.equal(matchesPassportFilter(dualBrIt, 'NON_EU'), false);
  assert.equal(matchesPassportFilter(nonEuArg, 'NON_EU'), true);
  assert.equal(matchesPassportFilter(domesticEng, 'DOMESTIC'), true);
  assert.equal(matchesPassportFilter(dualBrIt, 'DOMESTIC'), false);
  assert.equal(matchesPassportFilter(ireland, 'NO_WORK_PERMIT'), true);
  assert.equal(matchesPassportFilter(dualBrIt, 'NO_WORK_PERMIT'), false);
  assert.equal(
    matchesPassportFilter(
      evaluateTargetEligibility(
        { age: 21, nationality: 'Argentina' },
        { managedClubCountry: null },
      ),
      'DOMESTIC',
    ),
    false,
  );
  assert.equal(
    matchesPassportFilter(
      evaluateTargetEligibility({ age: 21, nationality: 'Ireland' }, { managedClubCountry: null }),
      'NO_WORK_PERMIT',
    ),
    true,
  );
});

test('R682: UK Home Nations 16-17 players can move intra-UK while Ireland/EU/EEA U18s remain blocked for UK clubs', () => {
  const scottish17 = evaluateTargetEligibility(
    { age: 17, birthDate: '2009-04-01', nationality: 'Scotland', clubCountry: 'Scotland' },
    { managedClubCountry: 'England', gameDateIso: '2026-10-01' },
  );
  assert.equal(scottish17.isBlockedForeignU18, false);

  const welsh16 = evaluateTargetEligibility(
    { age: 16, birthDate: '2010-06-01', nationality: 'Wales', clubCountry: 'Wales' },
    { managedClubCountry: 'England', gameDateIso: '2026-10-01' },
  );
  assert.equal(welsh16.isBlockedForeignU18, false);

  const scottish15 = evaluateTargetEligibility(
    { age: 15, birthDate: '2011-04-01', nationality: 'Scotland', clubCountry: 'Scotland' },
    { managedClubCountry: 'England', gameDateIso: '2026-10-01' },
  );
  assert.equal(scottish15.isBlockedForeignU18, true);

  const irish17 = evaluateTargetEligibility(
    { age: 17, birthDate: '2009-04-01', nationality: 'Ireland', clubCountry: 'Ireland' },
    { managedClubCountry: 'England', gameDateIso: '2026-10-01' },
  );
  assert.equal(irish17.isBlockedForeignU18, true);
});

test('R706: evaluateTargetEligibility enforces FIFA Art. 19(1), 19(2)(b), and 19(2)(e) club-country rules and safe missing-clubCountry fallbacks', () => {
  const gameDateIso = '2026-08-15';

  // Scenario 1: 16yo Brazil/Italy dual national at Brazilian club moving to Spain -> blocked (Art. 19(2)(b) requires EU/EEA origin club)
  const brItAtBrazilToSpain = evaluateTargetEligibility(
    {
      age: 16,
      birthDate: '2010-01-10',
      nationality: 'Brazil',
      secondNationality: 'Italy',
      clubCountry: 'Brazil',
    },
    { managedClubCountry: 'Spain', gameDateIso },
  );
  assert.equal(brItAtBrazilToSpain.isBlockedForeignU18, true);
  assert.equal(brItAtBrazilToSpain.mayMoveAsEuMinor, false);
  assert.equal(brItAtBrazilToSpain.hasEuEeaPassport, true);

  // Scenario 2: 16yo French national at English club moving to Germany -> blocked (England is outside EU/EEA)
  const frAtEnglandToGermany = evaluateTargetEligibility(
    { age: 16, birthDate: '2010-02-01', nationality: 'France', clubCountry: 'England' },
    { managedClubCountry: 'Germany', gameDateIso },
  );
  assert.equal(frAtEnglandToGermany.isBlockedForeignU18, true);
  assert.equal(frAtEnglandToGermany.mayMoveAsEuMinor, false);

  // Scenario 3: 16yo Scottish national at Spanish club moving to England -> blocked (Spain is outside UK Home Nations)
  const scoAtSpainToEngland = evaluateTargetEligibility(
    { age: 16, birthDate: '2010-03-01', nationality: 'Scotland', clubCountry: 'Spain' },
    { managedClubCountry: 'England', gameDateIso },
  );
  assert.equal(scoAtSpainToEngland.isBlockedForeignU18, true);

  // Scenario 4: 16yo English national at French club moving to England -> international minor transfer blocked until 18,
  // while passport-based isDomestic remains true for DOMESTIC passport filters
  const engAtFranceToEngland = evaluateTargetEligibility(
    { age: 16, birthDate: '2010-04-01', nationality: 'England', clubCountry: 'France' },
    { managedClubCountry: 'England', gameDateIso },
  );
  assert.equal(engAtFranceToEngland.isForeignMinor, true);
  assert.equal(engAtFranceToEngland.isBlockedForeignU18, true);
  assert.equal(engAtFranceToEngland.isDomestic, true);
  assert.equal(matchesPassportFilter(engAtFranceToEngland, 'DOMESTIC'), true);
  assert.equal(matchesPassportFilter(engAtFranceToEngland, 'NO_WORK_PERMIT'), true);

  // Scenario 5: 16yo Brazilian national already at English club moving to English club -> domestic transfer allowed,
  // while passport-based isDomestic remains false and isNonEu remains true
  const brAtEnglandToEngland = evaluateTargetEligibility(
    { age: 16, birthDate: '2010-04-01', nationality: 'Brazil', clubCountry: 'England' },
    { managedClubCountry: 'England', gameDateIso },
  );
  assert.equal(brAtEnglandToEngland.isForeignMinor, false);
  assert.equal(brAtEnglandToEngland.isBlockedForeignU18, false);
  assert.equal(brAtEnglandToEngland.isDomestic, false);
  assert.equal(matchesPassportFilter(brAtEnglandToEngland, 'DOMESTIC'), false);
  assert.equal(matchesPassportFilter(brAtEnglandToEngland, 'NON_EU'), true);

  // Missing / undecoded clubCountry fallbacks:
  // - Domestic nationality falls back to domestic (not blocked)
  const missingClubDomestic = evaluateTargetEligibility(
    { age: 16, birthDate: '2010-04-01', nationality: 'England', clubCountry: null },
    { managedClubCountry: 'England', gameDateIso },
  );
  assert.equal(missingClubDomestic.isBlockedForeignU18, false);
  assert.equal(missingClubDomestic.isDomestic, true);

  // - Unattached EU/EEA minor aged 16+ moving to an EU/EEA club is allowed under Art. 19(2)(b)
  const missingClubEu = evaluateTargetEligibility(
    { age: 16, birthDate: '2010-04-01', nationality: 'France', clubCountry: undefined },
    { managedClubCountry: 'Spain', gameDateIso },
  );
  assert.equal(missingClubEu.mayMoveAsEuMinor, true);
  assert.equal(missingClubEu.isBlockedForeignU18, false);

  // - UK Home Nation minor with unknown origin club is conservatively denied Art. 19(2)(e) exemption
  const missingClubUk = evaluateTargetEligibility(
    { age: 17, birthDate: '2009-04-01', nationality: 'Scotland', clubCountry: '--' },
    { managedClubCountry: 'England', gameDateIso },
  );
  assert.equal(missingClubUk.isBlockedForeignU18, true);
});

test('R816: evaluateTargetEligibility guards missing managedClubCountry and allows 16-17yo EU/EEA free agents while preserving hard blocks', () => {
  const gameDateIso = '2026-08-15';

  // 1) Domestic 17yo with empty managedClubCountry -> NOT blocked
  const domesticEmptyClub = evaluateTargetEligibility(
    { age: 17, birthDate: '2009-04-01', nationality: 'Belgium', clubCountry: 'Belgium' },
    { managedClubCountry: '', gameDateIso },
  );
  assert.equal(domesticEmptyClub.isForeignMinor, false);
  assert.equal(domesticEmptyClub.isBlockedForeignU18, false);
  assert.equal(domesticEmptyClub.shortBadgeLabel, null);
  assert.equal(domesticEmptyClub.fifaMinorWarning, null);

  // 2) 17yo EU free agent (empty clubCountry) moving to EU club -> allowed under Art. 19(2)(b)
  const eu17FreeAgent = evaluateTargetEligibility(
    { age: 17, birthDate: '2009-04-01', nationality: 'France', clubCountry: '' },
    { managedClubCountry: 'Spain', gameDateIso },
  );
  assert.equal(eu17FreeAgent.isForeignMinor, true);
  assert.equal(eu17FreeAgent.mayMoveAsEuMinor, true);
  assert.equal(eu17FreeAgent.isBlockedForeignU18, false);
  assert.equal(eu17FreeAgent.shortBadgeLabel, null);
  assert.equal(eu17FreeAgent.fifaMinorWarning, null);

  // 3) 15yo EU free agent moving to EU club -> still blocked (under EU_MINOR_AGE 16)
  const eu15FreeAgent = evaluateTargetEligibility(
    { age: 15, birthDate: '2011-04-01', nationality: 'France', clubCountry: '' },
    { managedClubCountry: 'Spain', gameDateIso },
  );
  assert.equal(eu15FreeAgent.isForeignMinor, true);
  assert.equal(eu15FreeAgent.mayMoveAsEuMinor, false);
  assert.equal(eu15FreeAgent.isBlockedForeignU18, true);

  // 4) 17yo non-EU free agent moving to EU club -> still blocked
  const nonEu17FreeAgent = evaluateTargetEligibility(
    { age: 17, birthDate: '2009-04-01', nationality: 'Brazil', clubCountry: '' },
    { managedClubCountry: 'Spain', gameDateIso },
  );
  assert.equal(nonEu17FreeAgent.isForeignMinor, true);
  assert.equal(nonEu17FreeAgent.mayMoveAsEuMinor, false);
  assert.equal(nonEu17FreeAgent.isBlockedForeignU18, true);

  // 5) 17yo EU player registered at a non-EU club moving to EU club -> still blocked
  const eu17AtNonEuClub = evaluateTargetEligibility(
    { age: 17, birthDate: '2009-04-01', nationality: 'France', clubCountry: 'Brazil' },
    { managedClubCountry: 'Spain', gameDateIso },
  );
  assert.equal(eu17AtNonEuClub.isForeignMinor, true);
  assert.equal(eu17AtNonEuClub.mayMoveAsEuMinor, false);
  assert.equal(eu17AtNonEuClub.isBlockedForeignU18, true);
});
