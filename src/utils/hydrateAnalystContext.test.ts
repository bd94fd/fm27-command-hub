import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildAnalystSaveContext,
  collectExtractionWarnings,
  resolveCompetitionRules,
} from './hydrateAnalystContext.ts';
import type { DecodedFmSavePayload } from './fmSaveHydrator';
import type { ActiveSuspensionRecord, RecruitmentTarget } from '../types/fmSave';
import type { PlayerRecord } from '../types/fm27';

const decoded = {
  meta: {
    fmsaveVersion: '0.6.2',
    game: 'FM27',
    build: 1875,
    saveName: 'zelzate.fm',
    clubName: 'KVV Zelzate',
    managerName: 'Boss',
  },
  playedMatches: [
    {
      dateIso: '2027-02-08',
      dateDmy: '8 Feb 2027',
      competition: 'Jupiler Pro League',
      opponent: 'Club Brugge',
      venue: 'H',
      result: 'W',
      score: '2-1',
      xGFor: 1.84,
      xGAgainst: 1.12,
      possession: 52,
      shotsFor: 12,
      shotsAgainst: 9,
      cccFor: 3,
      cccAgainst: 2,
    },
  ],
  upcomingFixtures: [
    {
      dateIso: '2027-02-22',
      dateDmy: '22 Feb 2027',
      competition: 'Jupiler Pro League',
      opponent: 'Anderlecht',
      venue: 'A',
    },
  ],
  activeInjuries: [],
  mentoring: [],
  facilities: null,
  jobVacancies: [],
  sponsorships: [],
  competitionRules: null,
  leagueStanding: null,
  players: [],
  extractionWarnings: [],
  warnings: [],
  fastSync: false,
} as unknown as DecodedFmSavePayload;

const baseInput = () => ({
  decoded,
  saveDateLabel: '15 Feb 2027',
  nextFixtureLabel: '22 Feb 2027 vs Anderlecht (Away)',
  leagueStandingLabel: '4th (51 Pts)',
  wageComplianceLabel: null,
  balanceLabel: '£1,250,000',
  financialRunway: null,
  changedPlayers: [],
  removedPlayers: [] as PlayerRecord[],
  newlyAddedCount: 1,
  recruitmentTargets: [] as RecruitmentTarget[],
  suspensions: [] as ActiveSuspensionRecord[],
});

test('the prompt opens with the exact in-game date, club and balance', () => {
  const prompt = buildAnalystSaveContext(baseInput());
  assert.match(prompt, /^\[LIVE FULL \.FM SAVE DECODED VIA FMSAVE 0\.6\.2/);
  assert.match(prompt, /EXACT CURRENT IN-GAME DATE: 15 Feb 2027/);
  assert.match(prompt, /Managed Club: KVV Zelzate \(Manager: Boss\)/);
  assert.match(prompt, /Live Balance: £1,250,000/);
  assert.match(prompt, /Live League Standing: 4th \(51 Pts\)/);
  assert.equal(prompt.includes('(undefined)'), false);
});

test('the recent match line keeps the xG and shot detail the analyst is allowed to quote', () => {
  const prompt = buildAnalystSaveContext(baseInput());
  assert.match(prompt, /8 Feb 2027 \[Jupiler Pro League\] vs Club Brugge \(H\): W 2-1/);
  assert.match(prompt, /xG 1\.84 - 1\.12 \| Poss 52% \| Shots 12 vs 9 \| CCC 3-2/);
});

test('a match with no xG from the reader is listed without xG instead of crashing the import', () => {
  const withoutXg = {
    ...decoded,
    playedMatches: [
      {
        dateIso: '2027-02-15',
        dateDmy: '15 Feb 2027',
        competition: 'Jupiler Pro League',
        opponent: 'Gent',
        venue: 'H',
        result: 'D',
        score: '1-1',
        xGFor: undefined,
      },
    ],
  } as unknown as DecodedFmSavePayload;
  const prompt = buildAnalystSaveContext({ ...baseInput(), decoded: withoutXg });
  assert.match(prompt, /15 Feb 2027 \[Jupiler Pro League\] vs Gent \(H\): D 1-1$/m);
  assert.ok(!prompt.includes('xG undefined'));
});

test('a ban in the next fixture competition is marked do-not-start', () => {
  const input = baseInput();
  input.suspensions = [
    {
      playerUid: 101,
      playerName: 'René Vanden Borre',
      competitionName: 'Jupiler Pro League',
      matchesRemaining: 2,
      scope: 'league',
      reason: 'Red card',
    } as ActiveSuspensionRecord,
  ];
  const prompt = buildAnalystSaveContext(input);
  assert.match(prompt, /René Vanden Borre: BANNED FOR NEXT MATCH/);
  assert.match(prompt, /DO NOT SELECT AS STARTER/);
});

test('a ban in another competition says the player is available', () => {
  const input = baseInput();
  input.suspensions = [
    {
      playerUid: 101,
      playerName: 'René Vanden Borre',
      competitionName: 'Belgian Cup',
      matchesRemaining: 1,
      scope: 'cup',
      reason: 'Two yellows',
    } as ActiveSuspensionRecord,
  ];
  const prompt = buildAnalystSaveContext(input);
  assert.match(prompt, /OTHER-COMPETITION BAN ONLY/);
  assert.match(prompt, /AVAILABLE FOR NEXT MATCH/);
});

test('empty sections state that nothing was found instead of going blank', () => {
  const prompt = buildAnalystSaveContext(baseInput());
  assert.match(prompt, /=== ACTIVE INJURIES ===\n- No active injuries reported in save\./);
  assert.match(
    prompt,
    /=== ACTIVE SUSPENSIONS \(DO NOT SELECT BANNED STARTERS\) ===\n- No active disciplinary suspensions\./,
  );
  assert.match(
    prompt,
    /=== LIVE MENTORING GROUPS IN SAVE ===\n- No mentoring groups returned by reader\./,
  );
  assert.match(
    prompt,
    /=== DIFFS AUTO-APPLIED TO SQUAD DATABASE[\s\S]*- Baseline synced directly from \.fm save\./,
  );
});

test('the prompt tells the analyst not to repeat squad detail and not to cite raw CA/PA', () => {
  const prompt = buildAnalystSaveContext(baseInput());
  assert.match(prompt, /SEE THE CANONICAL SQUAD PROFILES BLOCK/);
  assert.match(prompt, /NEVER cite raw hidden CA\/PA/);
});

test('the mission closes with the date so the action plan starts from it', () => {
  const prompt = buildAnalystSaveContext(baseInput());
  assert.match(prompt, /COMPLETE ACTION PLAN FROM 15 Feb 2027 FORWARD/);
  assert.match(prompt, /inGameDate="15 Feb 2027"/);
  assert.match(prompt, /22 Feb 2027 vs Anderlecht \(Away\)/);
});

test('the shortlist summary names the player, club and wage', () => {
  const input = baseInput();
  input.recruitmentTargets = [
    {
      name: 'Target One',
      primaryPosition: 'ST',
      age: 22,
      nationality: 'Belgium',
      currentClub: 'Gent',
      expires: '30 Jun 2027',
      currentWagePw: 900,
      transferValue: 500000,
      transferValueState: 'exact',
    },
  ] as unknown as RecruitmentTarget[];
  const prompt = buildAnalystSaveContext(input);
  assert.match(prompt, /MANAGER'S IN-GAME FM27 SHORTLIST \(1 PLAYERS\)/);
  assert.match(
    prompt,
    /- Target One \(ST, Age 22, Belgium\): Gent \(Exp 30 Jun 2027\) · Val £500,000 · Wage ~£900\/wk/,
  );
});

test('a capped transfer value is not quoted as a real number', () => {
  const input = baseInput();
  input.recruitmentTargets = [
    {
      name: 'Target Two',
      primaryPosition: 'CB',
      age: 24,
      nationality: 'Belgium',
      currentClub: 'Gent',
      expires: '30 Jun 2028',
      currentWagePw: 800,
      transferValue: 9000000,
      transferValueState: 'capped',
    },
  ] as unknown as RecruitmentTarget[];
  const prompt = buildAnalystSaveContext(input);
  assert.ok(!prompt.includes('9,000,000'));
});

test('competition rules become one readable line, and null rules produce none', () => {
  const withRules = {
    ...decoded,
    competitionRules: {
      competitionName: 'Jupiler Pro League',
      maxSquadSize: 25,
      minHomegrownClub: 4,
      matchdaySubsLimit: 5,
      u21Exempt: true,
    },
  } as unknown as DecodedFmSavePayload;
  const prompt = buildAnalystSaveContext({ ...baseInput(), decoded: withRules });
  assert.match(
    prompt,
    /Registration & Competition Rules \(Jupiler Pro League\): Max Squad 25 · Min HGC 4 · U21 Exempt: Yes · Subs Limit 5/,
  );

  const rules = resolveCompetitionRules({
    competitionRules: null,
    leagueStanding: { competitionName: 'Jupiler Pro League' },
  } as unknown as DecodedFmSavePayload);
  assert.equal(rules, null);
});

test('rules fall back to the league name when the reader omits one', () => {
  const rules = resolveCompetitionRules({
    competitionRules: { maxSquadSize: 25 },
    leagueStanding: { competitionName: 'Jupiler Pro League' },
  } as unknown as DecodedFmSavePayload);
  assert.equal(rules?.competitionName, 'Jupiler Pro League');
  assert.equal(rules?.maxSquadSize, 25);
  assert.equal(rules?.minHomegrownClub, null);
});

test('reader warnings dedupe, and a reversed sponsorship date adds one note', () => {
  const warnings = collectExtractionWarnings({
    extractionWarnings: ['note one'],
    warnings: ['note one', 'note two'],
    sponsorships: [{ dates_reordered: true }],
  } as unknown as DecodedFmSavePayload);
  assert.equal(warnings.length, 3);
  assert.equal(warnings[0], 'note one');
  assert.equal(warnings[1], 'note two');
  assert.match(warnings[2], /reversed the stored dates of 1 ended FM27 contract/);
});

test('contract clauses travel in their own appendix', () => {
  const withClauses = {
    ...decoded,
    players: [
      {
        name: 'René Vanden Borre',
        contractDetails: {
          promisedPlayingTime: 'Star Player',
          optionalExtensionYears: 1,
          releaseClauses: [{ type: 'Relegation', amount: 250000 }],
        },
      },
    ],
  } as unknown as DecodedFmSavePayload;
  const prompt = buildAnalystSaveContext({ ...baseInput(), decoded: withClauses });
  assert.match(prompt, /=== CONTRACT CLAUSES IN SAVE \(1 PLAYERS\) ===/);
  assert.match(prompt, /- René Vanden Borre: PT: Star Player · Club Opt \+1y · Relegation £250K/);
});

test('R491: buildAnalystSaveContext threads EUR and USD currency symbols across burn, sponsorships, shortlist, and clauses with zero £ leaks', () => {
  for (const sym of ['€', '$'] as const) {
    const richDecoded = {
      ...decoded,
      sponsorships: [
        {
          name: 'Main Kit Partner',
          type: 'Kit',
          annualValue: 180000,
          start: '01/07/2026',
          expires: '30/06/2029',
        },
      ],
      players: [
        {
          name: 'René Vanden Borre',
          contractDetails: {
            promisedPlayingTime: 'Star Player',
            releaseClauses: [{ type: 'Relegation', amount: 250000 }],
            otherClauses: [
              {
                category: 'wage_rise',
                label: 'Yearly Wage Rise',
                amount: 1200,
                percentage: null,
                triggerCount: null,
              },
            ],
          },
        },
      ],
    } as unknown as DecodedFmSavePayload;

    const common = {
      ...baseInput(),
      decoded: richDecoded,
      balanceLabel: `${sym}500,000`,
      wageComplianceLabel: `${sym}8,000/wk (under ${sym}10,000/wk)`,
      financialRunway: {
        currentBalance: 500000,
        status: 'Healthy' as const,
        runwayMonths: 14,
        monthlyBurnRate: 35000,
      },
      recruitmentTargets: [
        {
          uid: 301,
          name: 'Target Euro',
          primaryPosition: 'ST',
          age: 22,
          nationality: 'Belgium',
          currentClub: 'Gent',
          expires: '30 Jun 2027',
          currentWagePw: 900,
          transferValue: 500000,
          transferValueState: 'exact',
        },
      ] as unknown as RecruitmentTarget[],
    };

    // 1. Explicit currencySymbol
    const explicitPrompt = buildAnalystSaveContext({ ...common, currencySymbol: sym });
    assert.equal(explicitPrompt.includes('£'), false, `Explicit ${sym} prompt leaked £`);
    assert.ok(explicitPrompt.includes(`Monthly Burn: ${sym}35,000/mo`));
    assert.ok(explicitPrompt.includes(`Main Kit Partner ${sym}180K/yr`));
    assert.ok(explicitPrompt.includes(`Val ${sym}500,000`));
    assert.ok(explicitPrompt.includes(`Wage ~${sym}900/wk`));
    assert.ok(explicitPrompt.includes(`Yearly Wage Rise (${sym}1,200/wk)`));

    // 2. Inferred from balanceLabel when explicit currencySymbol is omitted
    const inferredPrompt = buildAnalystSaveContext(common);
    assert.equal(inferredPrompt.includes('£'), false, `Inferred ${sym} prompt leaked £`);
    assert.ok(inferredPrompt.includes(`Monthly Burn: ${sym}35,000/mo`));
    assert.ok(inferredPrompt.includes(`Yearly Wage Rise (${sym}1,200/wk)`));
  }
});

test('R491: buildAnalystSaveContext emits concise opponent scout and run-in summary and handles Fast Sync cleanly', () => {
  const fullSyncDecoded = {
    ...decoded,
    nextOpponentScout: {
      clubUid: 200,
      clubName: 'Anderlecht',
      last5Results: [
        {
          dateIso: '2027-02-10',
          dateDmy: '10/02/2027',
          competition: 'Jupiler Pro League',
          opponent: 'Genk',
          venue: 'H' as const,
          result: 'W' as const,
          score: '2-0',
        },
      ],
      absences: [
        {
          playerUid: 55,
          playerName: 'Jan Striker',
          position: 'ST',
          kind: 'injured' as const,
          detail: 'Ankle',
          expectedReturn: '01/03/2027',
        },
      ],
      outfieldAttributes: {
        pace: 14.1,
        passing: 13.8,
        defending: 13.2,
        aerial: 12.9,
        physical: 13.6,
        mental: 14.0,
        sampleSize: 10,
      },
      source: 'full_sync' as const,
    },
  } as unknown as DecodedFmSavePayload;

  const fullPrompt = buildAnalystSaveContext({ ...baseInput(), decoded: fullSyncDecoded });
  assert.match(fullPrompt, /=== MATCH PREP: OPPONENT & RUN-IN ===/);
  assert.match(fullPrompt, /Anderlecht Last 5: W \(3\/3pts\)/);
  assert.match(fullPrompt, /Jan Striker\(ST,inj\)/);
  assert.match(fullPrompt, /Opp Outfield: Pac 14\.1/);
  assert.match(fullPrompt, /Run-In \(1m\):/);

  const fastSyncPrompt = buildAnalystSaveContext({
    ...baseInput(),
    decoded: {
      ...decoded,
      fastSync: true,
      nextOpponentScout: null,
    } as unknown as DecodedFmSavePayload,
  });
  assert.match(fastSyncPrompt, /Opponent Scout \(Anderlecht\): Fast Sync/);
});

test('R550: buildAnalystSaveContext formats negative monthly burn rate with leading minus and guards partial save fields', () => {
  for (const sym of ['€', '$'] as const) {
    const prompt = buildAnalystSaveContext({
      ...baseInput(),
      balanceLabel: `${sym}500,000`,
      financialRunway: {
        status: 'Healthy',
        runwayMonths: 999,
        monthlyBurnRate: -45_000,
        currentBalance: 500_000,
      },
      currencySymbol: sym,
    });
    assert.equal(prompt.includes('£'), false, `Unexpected £ leak for ${sym}`);
    assert.ok(
      prompt.includes(`Monthly Burn: -${sym}45,000/mo`),
      `Expected -${sym}45,000/mo in:\n${prompt}`,
    );
  }

  const partialDecoded = {
    ...decoded,
    playedMatches: [
      {
        dateIso: '2027-02-01',
        dateDmy: '1 Feb 2027',
        competition: 'Jupiler Pro League',
        opponent: 'Broken xG FC',
        venue: 'H',
        result: 'W',
        score: '1-0',
        xGFor: Number.NaN,
        xGAgainst: 0.5,
      },
      {
        dateIso: '2027-02-05',
        dateDmy: '5 Feb 2027',
        competition: 'Jupiler Pro League',
        opponent: 'Partial xG FC',
        venue: 'A',
        result: 'D',
        score: '1-1',
        xGFor: 1.4,
        xGAgainst: undefined,
      },
      {
        dateIso: '2027-02-08',
        dateDmy: '8 Feb 2027',
        competition: 'Jupiler Pro League',
        opponent: 'Zero xG FC',
        venue: 'H',
        result: 'D',
        score: '0-0',
        xGFor: 0,
        xGAgainst: 0,
      },
    ],
    leagueStanding: {
      competitionName: '   ',
      rows: [
        {
          position: 1,
          clubUid: 10,
          clubName: 'KVV Zelzate',
          played: 20,
          won: 14,
          drawn: 3,
          lost: 3,
          goalsFor: 40,
          goalsAgainst: 18,
          goalDifference: 22,
          points: 45,
          form: ['W', 'W'],
        },
      ],
    },
  } as unknown as DecodedFmSavePayload;

  const partialPrompt = buildAnalystSaveContext({
    ...baseInput(),
    decoded: partialDecoded,
    recruitmentTargets: [
      {
        name: 'No Expiry Target',
        primaryPosition: 'MC',
        age: 23,
        nationality: 'Belgium',
        currentClub: 'Gent',
        isFreeAgent: false,
        expires: undefined,
        contractExpiryMonths: undefined,
        currentWagePw: 700,
      },
      {
        name: 'Zero Month Target',
        primaryPosition: 'ST',
        age: 25,
        nationality: 'Belgium',
        currentClub: 'Genk',
        isFreeAgent: false,
        expires: null,
        contractExpiryMonths: 0,
        currentWagePw: 850,
      },
    ] as unknown as RecruitmentTarget[],
  });

  // NaN xGFor omits xG suffix completely
  assert.match(partialPrompt, /1 Feb 2027 \[Jupiler Pro League\] vs Broken xG FC \(H\): W 1-0$/m);
  assert.equal(partialPrompt.includes('NaN'), false);
  // Missing xGAgainst renders '?' instead of fabricated '0.00'
  assert.match(partialPrompt, /vs Partial xG FC \(A\): D 1-1 \| xG 1\.40 - \?/);
  // Legitimate finite 0.00 xG is preserved
  assert.match(partialPrompt, /vs Zero xG FC \(H\): D 0-0 \| xG 0\.00 - 0\.00/);
  // Missing expiry omits parenthetical; 0 months is preserved
  assert.match(partialPrompt, /- No Expiry Target \(MC, Age 23, Belgium\): Gent · Wage/);
  assert.equal(partialPrompt.includes('Exp <=undefinedm'), false);
  assert.match(
    partialPrompt,
    /- Zero Month Target \(ST, Age 25, Belgium\): Genk \(Exp <=0m\) · Wage/,
  );
  // Blank competitionName omits '(undefined)' and falls back to 'League' on full table
  assert.match(partialPrompt, /Live League Standing: 4th \(51 Pts\)/);
  assert.match(partialPrompt, /=== FULL DOMESTIC LEAGUE TABLE \(League\) ===/);
  assert.equal(partialPrompt.includes('(undefined)'), false);

  // Present competitionName (with surrounding whitespace) renders trimmed
  const namedPrompt = buildAnalystSaveContext({
    ...baseInput(),
    decoded: {
      ...partialDecoded,
      leagueStanding: {
        ...partialDecoded.leagueStanding,
        competitionName: '  Jupiler Pro League  ',
      },
    } as unknown as DecodedFmSavePayload,
  });
  assert.match(namedPrompt, /Live League Standing \(Jupiler Pro League\): 4th \(51 Pts\)/);
  assert.match(namedPrompt, /=== FULL DOMESTIC LEAGUE TABLE \(Jupiler Pro League\) ===/);
});

test('R553: buildAnalystSaveContext redacts colon, equals, spaced, and spelled-out CA/PA tokens while preserving normal prose', () => {
  const leakyDecoded = {
    ...decoded,
    mentoring: [
      {
        label: 'Attacking Group (CA 145 / PA 175)',
        members: ['Alpha', 'Beta'],
      },
    ],
    warnings: ['Scout note leaked Current Ability: 138 and Potential Ability 180'],
    extractionWarnings: ['Parser warning: CA: 155 / PA: 178'],
  } as unknown as DecodedFmSavePayload;

  const prompt = buildAnalystSaveContext({
    ...baseInput(),
    decoded: leakyDecoded,
    changedPlayers: [
      {
        name: 'Joris Peeters',
        changes: ['Pace +1', 'CA=142 -> CA=146', 'ca 140 lower prose kept'],
      },
    ],
    recruitmentTargets: [
      {
        name: 'Target One',
        primaryPosition: 'ST',
        age: 21,
        nationality: 'Belgium',
        currentClub: 'Gent',
        isFreeAgent: false,
        expires: '30/06/2028',
        currentWagePw: 900,
        personality: 'Model Professional (PA=178, Potential Ability 180)',
      },
    ] as unknown as RecruitmentTarget[],
  });

  for (const forbidden of [
    'CA: 155',
    'PA: 178',
    'CA=142',
    'CA=146',
    'PA=178',
    'Current Ability: 138',
    'Potential Ability 180',
    'CA 145',
    'PA 175',
  ]) {
    assert.equal(
      prompt.includes(forbidden),
      false,
      `Expected buildAnalystSaveContext to redact "${forbidden}"`,
    );
  }
  assert.ok(prompt.includes('[redacted]'));
  assert.ok(
    prompt.includes('ca 140 lower prose kept'),
    'Lowercase space-delimited prose must not be over-redacted',
  );
});

test('R607: buildAnalystSaveContext prints Cashflow Positive for 999 runway sentinel and omits fabricated 0/wk wages across currencies', () => {
  for (const sym of ['£', '€', '$'] as const) {
    const positivePrompt = buildAnalystSaveContext({
      ...baseInput(),
      currencySymbol: sym,
      financialRunway: {
        status: 'Healthy',
        runwayMonths: 999,
        monthlyBurnRate: -15_000,
        currentBalance: 450_000,
      },
      recruitmentTargets: [
        {
          name: 'Zero Wage Target',
          primaryPosition: 'ST',
          age: 22,
          nationality: 'Belgium',
          currentClub: 'Deinze',
          isFreeAgent: false,
          expires: '30/06/2028',
          currentWagePw: 0,
          demandedWageEur: 0,
        },
        {
          name: 'Missing Wage Target',
          primaryPosition: 'MC',
          age: 24,
          nationality: 'Belgium',
          currentClub: '',
          isFreeAgent: true,
        },
      ] as unknown as RecruitmentTarget[],
    });

    assert.ok(
      positivePrompt.includes('Cashflow Positive'),
      `Expected Cashflow Positive for ${sym} save`,
    );
    assert.equal(positivePrompt.includes('999 months remaining'), false);
    assert.equal(positivePrompt.includes(`${sym}0/wk`), false);
    assert.equal(positivePrompt.includes('Wage ~'), false);
  }

  const finiteRunwayPrompt = buildAnalystSaveContext({
    ...baseInput(),
    currencySymbol: '£',
    financialRunway: {
      status: 'Warning',
      runwayMonths: 8,
      monthlyBurnRate: 25_000,
      currentBalance: 200_000,
    },
  });
  assert.ok(finiteRunwayPrompt.includes('8 months remaining'));
  assert.equal(finiteRunwayPrompt.includes('Cashflow Positive'), false);
});

test('R664: buildAnalystSaveContext handles undefined upcomingFixtures, playedMatches, activeInjuries, mentoring, players, and meta without throwing', () => {
  const partialDecoded = {
    upcomingFixtures: undefined,
    playedMatches: undefined,
    activeInjuries: undefined,
    mentoring: undefined,
    players: undefined,
    meta: undefined,
  } as unknown as DecodedFmSavePayload;

  const out = buildAnalystSaveContext({
    decoded: partialDecoded,
    saveDateLabel: '15/10/2027',
    nextFixtureLabel: '--',
    leagueStandingLabel: '',
    wageComplianceLabel: '',
    balanceLabel: '£250,000',
    financialRunway: null,
    changedPlayers: [],
    removedPlayers: [],
    newlyAddedCount: 0,
    recruitmentTargets: [],
    suspensions: [],
    currencySymbol: '£',
  });

  assert.equal(typeof out, 'string');
  assert.ok(out.includes('Managed Club: Managed Club (Manager: Human Manager)'));
  assert.ok(out.includes('No active injuries reported in save.'));
  assert.ok(out.includes('No mentoring groups returned by reader.'));
});
