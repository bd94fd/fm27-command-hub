import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOfflineTacticalBriefing,
  classifyOfflineBriefingIntent,
  type OfflineBriefingIntent,
} from './offlineBriefingEngine.ts';
import { ANALYST_CITATION_SECTIONS } from './analystCitations.ts';
import { checkFm27ResponseWarnings } from './fm27AccuracyCheck.ts';
import { PlayerRecord } from '../types/fm27.ts';
import { PERSONAL_PLAYBOOK_STORAGE_KEY } from './personalPlaybookSchema.ts';
import { SHORTLIST_AGENT_QUOTES_KEY } from './shortlistAgentQuotesSchema.ts';

function makePlayer(overrides: Partial<PlayerRecord>): PlayerRecord {
  return {
    id: overrides.id ?? 'p-1',
    number: overrides.number ?? 1,
    name: overrides.name ?? 'Test Player',
    position: overrides.position ?? 'ST',
    apps: '10',
    minutes: 900,
    rating: 7.1,
    goals: 5,
    xG: 4.2,
    xGPer90: 0.42,
    assists: 2,
    xA: 1.8,
    xAPer90: 0.18,
    drbPer90: 1.5,
    prPassesPer90: 3.0,
    hdrPct: 55,
    intPer90: 1.0,
    tckPct: 70,
    personality: 'Professional',
    age: 24,
    ability: 3.5,
    potential: 4.0,
    expires: '2027-06-30',
    nation: 'BEL',
    wagePw: 1200,
    status: 'Starter',
    attributes: {
      pace: 14,
      acceleration: 14,
      stamina: 14,
      jumpingReach: 13,
      determination: 15,
      passing: 13,
      finishing: 14,
      tackling: 10,
      firstTouch: 13,
      decisions: 13,
      workRate: 14,
      offTheBall: 14,
    },
    ipRole: 'Channel Forward',
    oopRole: 'Centre Forward',
    notes: '',
    ...overrides,
  };
}

describe('offlineBriefingEngine', () => {
  it('returns clean Awaiting .fm Save response with zero fake data when squad is empty', () => {
    const res = buildOfflineTacticalBriefing({
      clubName: '--',
      saveDate: '--',
      nextFixture: '--',
      leagueStandingSub: '--',
      wageSpend: '--',
      balance: '--',
      players: [],
      matches: [],
    });

    assert.equal(res.screenDetected, 'Offline Briefing — Awaiting .fm Save');
    assert.match(res.analysisMarkdown, /No `\.fm` save or squad export is loaded yet/);
    assert.equal(res.chronicleOutcomeMetric, 'Offline');
  });

  it('generates structured offline briefing with expiring contracts, injuries, and zero raw CA/PA', () => {
    const players: PlayerRecord[] = [
      makePlayer({
        id: 'gk-1',
        name: 'Jan Keeper',
        position: 'GK',
        ability: 3.5,
        contractExpiryMonths: 4,
      }),
      makePlayer({
        id: 'st-1',
        name: 'Lars Striker',
        position: 'ST',
        ability: 4.0,
        status: 'Injured',
      }),
    ];

    const res = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '2027-02-14',
      nextFixture: 'Jong Cercle (A)',
      leagueStandingSub: '3rd in 1e Nationale',
      wageSpend: '€18,400 p/w',
      balance: '€245,000',
      players,
      matches: [],
      fallbackReason: 'GEMINI_API_KEY not configured',
    });

    assert.equal(res.screenDetected, 'Offline DoF & Tactical Briefing');
    assert.match(res.analysisMarkdown, /KVV Zelzate/);
    assert.match(res.analysisMarkdown, /Jan Keeper/);
    assert.match(res.analysisMarkdown, /Lars Striker/);
    assert.match(res.analysisMarkdown, /Jong Cercle \(A\)/);
    assert.doesNotMatch(res.analysisMarkdown, /\bCA\s*[:=]|\bPA\s*[:=]/i);
    assert.ok(res.immediateClicks.length > 0);
  });

  it('separates current-season League/Cup/Friendlies and excludes other-competition bans from next-match suspensions', () => {
    const squad: PlayerRecord[] = [
      makePlayer({ id: 'gk', name: 'Rene GK', position: 'GK', positionRatings: { GK: 20 } }),
      makePlayer({
        id: 'st-cup-ban',
        uid: 901,
        name: 'Cup Banned Striker',
        position: 'ST',
        positionRatings: { ST: 20 },
        activeSuspensions: [
          {
            playerUid: 901,
            playerName: 'Cup Banned Striker',
            competitionName: 'Croky Cup',
            scope: 'cup',
            reason: 'Red Card',
            matchesRemaining: 1,
          },
        ],
      }),
    ];

    const res = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: '18/09/2027 vs KVK Ninove (H)',
      leagueStandingSub: '#6',
      wageSpend: '£9,000/wk',
      balance: '-£700K',
      players: squad,
      matches: [
        {
          id: 'm-lge',
          eventNumber: 1,
          date: '12/09/2027',
          competition: 'Eerste Nationale VV',
          opponent: 'KVK Ninove',
          venue: 'H',
          result: 'W',
          score: '2 - 0',
          xGFor: 1.8,
          xGAgainst: 0.5,
          possession: 55,
          passCompletion: 82,
          shotsFor: '12 (6)',
          shotsAgainst: '5 (2)',
          cccFor: 2,
          cccAgainst: 0,
          goalTimeline: '',
          potm: '',
          defensiveWatchpoints: '',
          tacticalAudit: '',
        },
        {
          id: 'm-frd',
          eventNumber: 2,
          date: '20/07/2027',
          competition: 'Friendly',
          opponent: 'Amateur XI',
          venue: 'H',
          result: 'W',
          score: '5 - 0',
          xGFor: 4.0,
          xGAgainst: 0.2,
          possession: 65,
          passCompletion: 88,
          shotsFor: '20 (10)',
          shotsAgainst: '2 (1)',
          cccFor: 5,
          cccAgainst: 0,
          goalTimeline: '',
          potm: '',
          defensiveWatchpoints: '',
          tacticalAudit: '',
        },
      ],
      hydratedFmSave: {
        decodedPayload: {
          meta: {
            clubName: 'KVV Zelzate',
            managerName: 'Bobby Dean',
            gameDateDmy: '15/09/2027',
            gameDateIso: '2027-09-15',
            saveName: 'test.fm',
          },
          players: [],
          staff: [],
          playedMatches: [],
          upcomingFixtures: [
            {
              dateDmy: '18/09/2027',
              competition: 'Eerste Nationale VV',
              opponent: 'KVK Ninove',
              venue: 'H',
            },
          ],
        },
      } as never,
    });

    assert.match(
      res.analysisMarkdown,
      /Competitive Record \(2027\/28\):\*\* League: 1 GP \(1W-0D-0L/,
    );
    assert.match(res.analysisMarkdown, /Friendlies \(excluded\): 1GP/);
    assert.match(res.analysisMarkdown, /Suspended for Next Match \(0\):\*\* None/);
    assert.match(
      res.analysisMarkdown,
      /Other-Comp Bans Only \(Eligible Next Match\): Cup Banned Striker/,
    );
    assert.doesNotMatch(res.analysisMarkdown, /\bCA\s*[:=]|\bPA\s*[:=]/i);
  });

  it('R244: classifies queries into all seven offline briefing intents', () => {
    assert.equal(classifyOfflineBriefingIntent(''), 'full_briefing');
    assert.equal(
      classifyOfflineBriefingIntent(
        'Imported auto_save.fm — analyse my squad, played results, league standing, finances, and injuries',
      ),
      'full_briefing',
    );
    assert.equal(
      classifyOfflineBriefingIntent(
        "Explain how Bobby Dean's FM27 Playbook v2.0 Dual-Phase 4-3-3 and 62m/75m substitution script work.",
      ),
      'playbook_guide',
    );
    assert.equal(
      classifyOfflineBriefingIntent(
        'Show my strongest IP/OOP lineup without injured or suspended players',
      ),
      'tactics_and_xi',
    );
    assert.equal(
      classifyOfflineBriefingIntent('Which expiring contracts should I renew vs. release?'),
      'contracts_and_transfers',
    );
    assert.equal(
      classifyOfflineBriefingIntent('Who is injured or suspended for the next match?'),
      'injuries_and_availability',
    );
    assert.equal(
      classifyOfflineBriefingIntent('Who should take our corners and set pieces?'),
      'set_pieces',
    );
    assert.equal(
      classifyOfflineBriefingIntent('How are our finances, wage spend, and recent league form?'),
      'form_and_finances',
    );
  });

  it('R244: answers Playbook questions from FM27 knowledge base with zero fake data when no save is loaded', () => {
    const res = buildOfflineTacticalBriefing({
      clubName: '--',
      saveDate: '--',
      nextFixture: '--',
      leagueStandingSub: '--',
      wageSpend: '--',
      balance: '--',
      players: [],
      matches: [],
      userQuery:
        "Explain how Bobby Dean's FM27 Playbook v2.0 Dual-Phase 4-3-3 and 62m/75m substitution script work.",
      fallbackReason: 'Live AI Analyst is unavailable right now',
    });

    assert.match(res.screenDetected, /^Local Briefing — /);
    assert.equal(res.chronicleOutcomeMetric, 'Local Playbook');
    assert.match(res.analysisMarkdown, /Import your `\.fm` save file anytime/i);
    assert.doesNotMatch(res.analysisMarkdown, /Zero-API-Key/i);
    assert.doesNotMatch(res.analysisMarkdown, /\bCA\s*[:=]|\bPA\s*[:=]/i);
    assert.equal(
      checkFm27ResponseWarnings(res.analysisMarkdown).passed,
      true,
      'Playbook local replies must not trip FM27 retired-role warnings',
    );
    assert.deepEqual(
      res.sourceCitations,
      ['Knowledge Base'],
      `Expected canonical Knowledge Base citation, got: ${JSON.stringify(res.sourceCitations)}`,
    );
    assert.equal(
      res.sourceCitations.some((c) => c.startsWith('FM27 Playbook ·')),
      false,
      'Offline briefing must not flatten citations to FM27 Playbook',
    );
  });

  it('R285: excludes out-of-build and personal-heuristic entries and uses FM27_GUIDANCE_REGISTRY training copy', () => {
    const players: PlayerRecord[] = [
      makePlayer({
        id: 'gk-1',
        name: 'Jan Keeper',
        position: 'GK',
        ability: 3.5,
      }),
      makePlayer({
        id: 'st-1',
        name: 'Lars Striker',
        position: 'ST',
        ability: 4.0,
      }),
    ];

    // 1. Out-of-build filtering: 27.0.1 save must not receive 27.1.0/27.2.0/27.2.1 patch entries
    const build2701 = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '2027-02-14',
      nextFixture: 'Jong Cercle (A)',
      leagueStandingSub: '3rd',
      wageSpend: '€18,400 p/w',
      balance: '€245,000',
      players,
      matches: [],
      userQuery: 'Patch 27.2.1 hotfix instant result highlights',
      hydratedFmSave: {
        decodedPayload: {
          meta: {
            clubName: 'KVV Zelzate',
            managerName: 'Bobby Dean',
            gameDateDmy: '14/02/2027',
            gameDateIso: '2027-02-14',
            saveName: 'old2701.fm',
            build: '27.0.1+2503222',
          },
          players: [],
          staff: [],
          playedMatches: [],
          upcomingFixtures: [],
        },
      } as never,
    });
    assert.doesNotMatch(build2701.analysisMarkdown, /27\.2\.1 Hotfix/i);

    // 2. Personal-heuristic entries must be excluded from verified offline responses
    const heuristicQuery = buildOfflineTacticalBriefing({
      clubName: '--',
      saveDate: '--',
      nextFixture: '--',
      leagueStandingSub: '--',
      wageSpend: '--',
      balance: '--',
      players: [],
      matches: [],
      userQuery: '3-player model citizen mentoring group playbook',
    });
    assert.doesNotMatch(
      heuristicQuery.analysisMarkdown,
      /3-Player Mentoring Group Construction Playbook/i,
    );
    assert.equal(
      heuristicQuery.sourceCitations.some((c) => c.includes('Personal Heuristic')),
      false,
    );

    // 3. Training copy must come from FM27_GUIDANCE_REGISTRY and omit retired session names
    const tacticsBriefing = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '2027-02-14',
      nextFixture: 'Jong Cercle (A)',
      leagueStandingSub: '3rd',
      wageSpend: '€18,400 p/w',
      balance: '€245,000',
      players,
      matches: [],
      userQuery: 'Show my strongest IP/OOP lineup',
    });
    assert.match(
      tacticsBriefing.analysisMarkdown,
      /Build Up, Chance Creation, and Pressing Intensity|Post-Match Recovery \+ Rest/,
    );
    assert.doesNotMatch(
      tacticsBriefing.analysisMarkdown,
      /Match Tactics|Positional Role|Match Preview|Team Bonding/,
    );
  });

  it('R244: routes loaded-save offline queries to focused sections without Zero-API-Key jargon', () => {
    const players: PlayerRecord[] = [
      makePlayer({
        id: 'gk-1',
        name: 'Jan Keeper',
        position: 'GK',
        ability: 3.5,
        contractExpiryMonths: 4,
      }),
      makePlayer({
        id: 'st-1',
        name: 'Lars Striker',
        position: 'ST',
        ability: 4.0,
        status: 'Injured',
      }),
      makePlayer({
        id: 'dc-1',
        name: 'Koen Aerial',
        position: 'DC',
        ability: 3.8,
        attributes: {
          pace: 12,
          acceleration: 12,
          stamina: 14,
          jumpingReach: 17,
          determination: 15,
          passing: 11,
          finishing: 7,
          tackling: 15,
          firstTouch: 11,
          decisions: 14,
          workRate: 13,
          offTheBall: 10,
        },
      }),
    ];

    const baseInput = {
      clubName: 'KVV Zelzate',
      saveDate: '2027-02-14',
      nextFixture: 'Jong Cercle (A)',
      leagueStandingSub: '3rd in 1e Nationale',
      wageSpend: '€18,400 p/w',
      balance: '€245,000',
      players,
      matches: [],
      fallbackReason: 'GEMINI_API_KEY not configured',
    };

    const cases: Array<{ query: string; expectedScreen: RegExp; expectedBody: RegExp }> = [
      {
        query: 'Which expiring contracts should I renew vs. release?',
        expectedScreen: /Contracts & Transfers/,
        expectedBody: /Jan Keeper/,
      },
      {
        query: 'Show my strongest IP/OOP lineup without injured or suspended players',
        expectedScreen: /Tactics & XI/,
        expectedBody: /Projected XI Role Fit/,
      },
      {
        query: 'Who is injured or suspended for the next match?',
        expectedScreen: /Injuries & Availability/,
        expectedBody: /Lars Striker/,
      },
      {
        query: 'Who should take our corners and set pieces?',
        expectedScreen: /Set Pieces/,
        expectedBody: /Set-Piece Specialists/,
      },
      {
        query: 'How are our finances and league standing?',
        expectedScreen: /Form & Finances/,
        expectedBody: /€245,000/,
      },
      {
        query: 'How does Tactical Effectiveness work in FM27?',
        expectedScreen: /Local Briefing —/,
        expectedBody: /Applied to KVV Zelzate/,
      },
    ];

    for (const c of cases) {
      const res = buildOfflineTacticalBriefing({ ...baseInput, userQuery: c.query });
      assert.match(res.screenDetected, c.expectedScreen, `screenDetected for "${c.query}"`);
      assert.match(res.analysisMarkdown, c.expectedBody, `analysisMarkdown for "${c.query}"`);
      assert.doesNotMatch(res.analysisMarkdown, /Zero-API-Key|GEMINI_API_KEY|API key/i);
      assert.doesNotMatch(res.analysisMarkdown, /\bCA\s*[:=]|\bPA\s*[:=]/i);
      assert.ok(res.immediateClicks.length > 0);
      assert.ok(res.followUpQuestions.length > 0);
    }
  });

  it('R287: classifies shortlist, staff, and named player intents without false positives on generic words', () => {
    const players: PlayerRecord[] = [
      makePlayer({ id: 'gk-1', name: 'Jan Keeper', position: 'GK' }),
      makePlayer({ id: 'st-1', name: 'Mbey Epolo', position: 'ST' }),
      makePlayer({ id: 'mc-1', name: 'Kévin De Bruyne', position: 'MC' }),
    ];

    assert.equal(
      classifyOfflineBriefingIntent(
        'Which shortlisted midfielders have high stamina?',
        null,
        players,
      ),
      'shortlist_and_recruitment',
    );
    assert.equal(
      classifyOfflineBriefingIntent('Review my backroom coaching staff and physios', null, players),
      'staff_review',
    );
    assert.equal(
      classifyOfflineBriefingIntent('Evaluate Mbey Epolo this season', null, players),
      'player_evaluation',
    );
    assert.equal(
      classifyOfflineBriefingIntent('How is Epolo performing?', null, players),
      'player_evaluation',
    );
    assert.equal(
      classifyOfflineBriefingIntent('Should we renew Kevin De Bruyne?', null, players),
      'player_evaluation',
    );
    // Stopword safety: "keeper" alone must not trigger player_evaluation for "Jan Keeper"
    assert.equal(
      classifyOfflineBriefingIntent('Who should start as goalkeeper?', null, players),
      'tactics_and_xi',
    );
  });

  it('R287: routes corners, contracts, shortlist, staff, and named player queries to distinct tailored briefings with FM27 in-game clicks only', () => {
    const players: PlayerRecord[] = [
      makePlayer({
        id: 'gk-1',
        name: 'Jan Keeper',
        position: 'GK',
        ability: 3.5,
        potential: 3.5,
        contractExpiryMonths: 4,
        wagePw: 1100,
      }),
      makePlayer({
        id: 'st-1',
        name: 'Mbey Epolo',
        position: 'ST',
        apps: '18',
        minutes: 1520,
        goals: 11,
        xG: 8.6,
        assists: 4,
        xA: 2.9,
        rating: 7.42,
        ability: 4.0,
        potential: 4.5,
        wagePw: 1450,
        expires: '2027-06-30',
        contractExpiryMonths: 5,
        positionRatings: { ST: 20, AML: 15 },
        isCaptain: true,
        attributes: {
          pace: 16,
          acceleration: 16,
          stamina: 15,
          jumpingReach: 13,
          heading: 12,
          corners: 9,
          crossing: 11,
          technique: 13,
          passing: 12,
          finishing: 15,
          tackling: 8,
          decisions: 13,
          workRate: 14,
          offTheBall: 15,
        },
      }),
      makePlayer({
        id: 'dc-1',
        name: 'Koen Aerial',
        position: 'DC',
        ability: 3.8,
        preferredFoot: 'Right',
        attributes: {
          pace: 12,
          acceleration: 12,
          stamina: 14,
          jumpingReach: 17,
          heading: 16,
          corners: 8,
          crossing: 9,
          technique: 10,
          passing: 11,
          finishing: 7,
          tackling: 15,
          firstTouch: 11,
          decisions: 14,
          workRate: 13,
          offTheBall: 10,
        },
      }),
      makePlayer({
        id: 'dl-1',
        name: 'Lukas Leftfoot',
        position: 'DL',
        ability: 3.5,
        preferredFoot: 'Left',
        leftFoot: 20,
        rightFoot: 8,
        attributes: {
          pace: 15,
          acceleration: 15,
          stamina: 15,
          jumpingReach: 10,
          heading: 9,
          corners: 15,
          crossing: 15,
          technique: 14,
          passing: 13,
          finishing: 8,
          tackling: 13,
          decisions: 13,
          workRate: 14,
        },
      }),
      makePlayer({
        id: 'dr-1',
        name: 'Bram Recovery',
        position: 'DR',
        ability: 3.5,
        preferredFoot: 'Right',
        attributes: {
          pace: 17,
          acceleration: 16,
          stamina: 15,
          jumpingReach: 10,
          heading: 10,
          corners: 14,
          crossing: 14,
          technique: 13,
          passing: 13,
          finishing: 8,
          tackling: 15,
          decisions: 14,
          workRate: 14,
        },
      }),
    ];

    const trackedTargets = [
      {
        uid: 1001,
        name: 'Niels Engine',
        primaryPosition: 'MC',
        secondaryPositions: ['DM'],
        age: 22,
        nationality: 'BEL',
        currentClub: 'Deinze',
        isFreeAgent: true,
        currentWagePw: 550,
        demandedWageEur: 550,
        transferValue: 0,
        expires: '2027-06-30',
        contractExpiryMonths: 0,
        personality: 'Professional',
        attributes: {
          pace: 14,
          stamina: 17,
          passing: 14,
          workRate: 16,
          tackling: 13,
          decisions: 14,
          jumpingReach: 11,
          finishing: 10,
        },
      },
      {
        uid: 1002,
        name: 'Expensive Star',
        primaryPosition: 'MC',
        secondaryPositions: [],
        age: 25,
        nationality: 'FRA',
        currentClub: 'Club Brugge',
        isFreeAgent: false,
        currentWagePw: 12000,
        demandedWageEur: 12000,
        transferValue: 2500000,
        expires: '2029-06-30',
        contractExpiryMonths: 28,
        personality: 'Driven',
        attributes: {
          pace: 15,
          stamina: 18,
          passing: 16,
          workRate: 15,
          tackling: 14,
          decisions: 15,
          jumpingReach: 12,
          finishing: 13,
        },
      },
    ];

    const recruitmentCases = [
      {
        id: 'rc-1',
        playerName: 'Niels Engine',
        position: 'MC',
        age: 22,
        currentClub: 'Deinze',
        targetIpRole: 'Central Midfielder',
        targetOopRole: 'Central Midfielder',
        interest: 'Interested' as const,
        stage: 'Agent Enquiry' as const,
        estimatedFee: 'Free',
        estimatedWagePw: 600,
        expiresOn: '2027-06-30',
        notes: 'High stamina engine',
        updatedAt: '2027-02-14',
      },
    ];

    const staff = [
      {
        id: 'stf-1',
        name: 'Pieter Coach',
        role: 'Coach',
        age: 42,
        nation: 'BEL',
        club: 'KVV Zelzate',
        wagePw: 450,
        expires: '2027-06-30',
        attributes: {
          attacking: 12,
          defending: 11,
          fitness: 10,
          goalkeeping: 5,
          mental: 11,
          possession: 12,
          set_pieces: 10,
          tactical: 12,
          technical: 11,
          working_with_youngsters: 12,
          adaptability: 10,
          authority: 12,
          determination: 13,
          judging_player_ability: 11,
          judging_player_potential: 11,
          judging_staff_ability: 10,
          man_management: 11,
          motivating: 12,
          negotiating: 8,
          physiotherapy: 4,
          sports_science: 4,
          tactical_knowledge: 12,
          analysing_data: 10,
        },
      },
    ];

    const baseInput = {
      clubName: 'KVV Zelzate',
      saveDate: '2027-02-14',
      nextFixture: 'Jong Cercle (A)',
      leagueStandingSub: '3rd in 1e Nationale',
      wageSpend: '€18,400 p/w',
      balance: '€245,000',
      players,
      matches: [],
      staff,
      recruitmentCases,
      trackedTargets,
      hydratedFmSave: {
        canonicalBalanceNum: 245000,
        decodedPayload: {
          meta: {
            clubName: 'KVV Zelzate',
            managerName: 'Bobby Dean',
            gameDateDmy: '14/02/2027',
            gameDateIso: '2027-02-14',
            saveName: 'zelzate.fm',
          },
          finances: {
            balance: 245000,
            wagePayrollWeekly: 18400,
            wageBudgetWeekly: 20000,
            transferBudgetRemaining: 50000,
            currencySymbol: '€',
          },
          players: [],
          staff: [],
          playedMatches: [],
          upcomingFixtures: [],
        },
      } as never,
    };

    const cornersRes = buildOfflineTacticalBriefing({
      ...baseInput,
      userQuery: 'Who should take our corners and set pieces?',
    });
    const contractsRes = buildOfflineTacticalBriefing({
      ...baseInput,
      userQuery: 'Which expiring contracts should I renew vs. release?',
    });
    const shortlistRes = buildOfflineTacticalBriefing({
      ...baseInput,
      userQuery: 'Which shortlisted midfielders have the best stamina within budget?',
    });
    const staffRes = buildOfflineTacticalBriefing({
      ...baseInput,
      userQuery: 'Audit my backroom coaching staff and missing roles',
    });
    const playerRes = buildOfflineTacticalBriefing({
      ...baseInput,
      userQuery: 'Evaluate Mbey Epolo for me',
    });
    const overviewRes = buildOfflineTacticalBriefing({
      ...baseInput,
      userQuery: '',
    });

    // Distinct tailored outputs
    const markdowns = new Set([
      cornersRes.analysisMarkdown,
      contractsRes.analysisMarkdown,
      shortlistRes.analysisMarkdown,
      staffRes.analysisMarkdown,
      playerRes.analysisMarkdown,
      overviewRes.analysisMarkdown,
    ]);
    assert.equal(markdowns.size, 6, 'all six queries must produce distinct analysisMarkdown');

    // Corners: aerial threats, L/R takers, AND rest-defence recovery defenders
    assert.match(cornersRes.screenDetected, /Set Pieces/);
    assert.match(cornersRes.analysisMarkdown, /Koen Aerial/);
    assert.match(cornersRes.analysisMarkdown, /Lukas Leftfoot/);
    assert.match(cornersRes.analysisMarkdown, /Rest-Defence Recovery Defenders/);
    assert.match(cornersRes.analysisMarkdown, /Bram Recovery/);

    // Shortlist: attribute sorting, budget-blocked caveat, recruitment cases, and realism note
    assert.match(shortlistRes.screenDetected, /Shortlist & Recruitment/);
    assert.match(shortlistRes.analysisMarkdown, /Stamina/);
    assert.match(shortlistRes.analysisMarkdown, /Niels Engine/);
    assert.match(shortlistRes.analysisMarkdown, /Expensive Star/);
    assert.match(shortlistRes.analysisMarkdown, /Budget-Blocked Caveat/);
    assert.match(shortlistRes.analysisMarkdown, /current club wage/i);
    assert.match(shortlistRes.analysisMarkdown, /Active Recruitment Cases/);
    assert.ok(
      shortlistRes.immediateClicks.some((c) => c.includes('Ask Agent About Availability')),
      `Expected FM27 agent click, got: ${JSON.stringify(shortlistRes.immediateClicks)}`,
    );

    // Staff review: uses buildStaffActionPlan on local staff
    assert.match(staffRes.screenDetected, /Backroom Staff Review/);
    assert.match(staffRes.analysisMarkdown, /Missing Backroom Roles|Overloaded Pitch Coaches/);
    assert.match(staffRes.analysisMarkdown, /Pieter Coach/);

    // Named player evaluation: stars, PosFam, full season stats, contract, transfer audit verdict
    assert.match(playerRes.screenDetected, /Player Evaluation \(Mbey Epolo\)/);
    assert.match(playerRes.analysisMarkdown, /4\.0★/);
    assert.match(playerRes.analysisMarkdown, /4\.5★/);
    assert.match(playerRes.analysisMarkdown, /ST \(20\/20\)/);
    assert.match(playerRes.analysisMarkdown, /Apps 18 \(1520 mins\)/);
    assert.match(playerRes.analysisMarkdown, /Goals 11 vs 8\.60 xG \(\+2\.40\)/);
    assert.match(playerRes.analysisMarkdown, /Assists 4 vs 2\.90 xA/);
    assert.match(playerRes.analysisMarkdown, /Avg Rating 7\.42/);
    assert.match(playerRes.analysisMarkdown, /Transfer Audit Verdict/);

    // Global guardrails: zero raw CA/PA and zero Command Hub web tabs in immediateClicks
    const forbiddenWebTabs =
      /Tactical War Room|Open Transfers|Open Squad|Tactics & Corners|Open Hub|in Matches/i;
    for (const res of [cornersRes, contractsRes, shortlistRes, staffRes, playerRes, overviewRes]) {
      assert.doesNotMatch(res.analysisMarkdown, /\bCA\s*[:=]|\bPA\s*[:=]/i);
      assert.ok(res.immediateClicks.length > 0);
      assert.ok(res.followUpQuestions.length > 0);
      for (const click of res.immediateClicks) {
        assert.doesNotMatch(
          click,
          forbiddenWebTabs,
          `immediateClicks must not reference Command Hub web tabs: "${click}"`,
        );
      }
    }
  });

  it('R287: handles empty staff and empty shortlist gracefully without fabricating records', () => {
    const players = [makePlayer({ id: 'st-1', name: 'Mbey Epolo', position: 'ST' })];
    const baseInput = {
      clubName: 'KVV Zelzate',
      saveDate: '2027-02-14',
      nextFixture: 'Jong Cercle (A)',
      leagueStandingSub: '3rd',
      wageSpend: '£10,000/wk',
      balance: '£200K',
      players,
      matches: [],
    };

    const emptyStaffRes = buildOfflineTacticalBriefing({
      ...baseInput,
      userQuery: 'Review my coaching staff',
    });
    assert.match(emptyStaffRes.screenDetected, /Backroom Staff Review/);
    assert.match(emptyStaffRes.analysisMarkdown, /No backroom staff records are loaded/i);

    const emptyShortlistRes = buildOfflineTacticalBriefing({
      ...baseInput,
      userQuery: 'Who should I sign from my shortlist?',
    });
    assert.match(emptyShortlistRes.screenDetected, /Shortlist & Recruitment/);
    assert.match(emptyShortlistRes.analysisMarkdown, /No shortlisted targets are loaded/i);
  });

  it('R386: builds offline tactical summaries from the selected saved tactic slot 2 and slot 3 with slot indicators and safe clamping', () => {
    const players = [makePlayer({ id: 'st-1', name: 'Mbey Epolo', position: 'ST' })];
    const makeSavedTactic = (
      index: number,
      name: string,
      ip: string,
      oop: string,
      mentality: string,
    ) => ({
      index,
      name,
      inPossessionFormation: ip,
      outOfPossessionFormation: oop,
      mentality,
      styleName: 'Custom',
      teamInstructions: { inPossession: [], inTransition: [], outOfPossession: [] },
      slots: [],
    });

    const hydratedMulti = {
      saveDateLabel: '14/02/2027',
      lastMatchTactic: {
        tacticName: 'Slot 1 Primary',
        inPossessionFormation: '4-3-3 DM Wide',
        outOfPossessionFormation: '4-4-2',
        mentality: 'Positive',
        styleName: 'Gegenpress',
        tacticalEffectivenessScore: 80,
        starters: [],
        substitutes: [],
        teamInstructions: { inPossession: [], inTransition: [], outOfPossession: [] },
        tacticalEffectivenessNotes: [],
      },
      decodedPayload: {
        meta: { clubName: 'KVV Zelzate', managerName: 'Bobby Dean', gameDateDmy: '14/02/2027' },
        tactics: [
          makeSavedTactic(0, 'Slot 1 Primary', '4-3-3 DM Wide', '4-4-2', 'Positive'),
          makeSavedTactic(1, 'Slot 2 Counter', '4-2-3-1 DM AM Wide', '4-4-1-1', 'Balanced'),
          makeSavedTactic(2, 'Slot 3 Low Block', '3-4-2-1 DM', '5-4-1', 'Cautious'),
        ],
      },
    } as never;

    const baseInput = {
      clubName: 'KVV Zelzate',
      saveDate: '2027-02-14',
      nextFixture: 'Jong Cercle (A)',
      leagueStandingSub: '3rd',
      wageSpend: '£10,000/wk',
      balance: '£200K',
      players,
      matches: [],
      hydratedFmSave: hydratedMulti,
    };

    // Fallback path: tactics_and_xi intent on slot 3 (index 2)
    const slot3TacticsRes = buildOfflineTacticalBriefing({
      ...baseInput,
      selectedSavedTacticIndex: 2,
      userQuery: 'Review my Best XI and tactic shape',
    });
    assert.match(
      slot3TacticsRes.analysisMarkdown,
      /Active Save Tactic \(Slot 3 Low Block · Slot 3\/3\)/,
    );
    assert.match(slot3TacticsRes.analysisMarkdown, /IP 3-4-2-1 DM \/ OOP 5-4-1/);
    assert.doesNotMatch(slot3TacticsRes.analysisMarkdown, /Slot 1 Primary/);

    // Fallback path: full_briefing snapshot on slot 2 (index 1)
    const slot2FullRes = buildOfflineTacticalBriefing({
      ...baseInput,
      selectedSavedTacticIndex: 1,
      userQuery: '',
    });
    assert.match(
      slot2FullRes.analysisMarkdown,
      /Active Save Tactic \(Slot 2 Counter · Slot 2\/3\)/,
    );
    assert.match(slot2FullRes.analysisMarkdown, /IP 4-2-3-1 DM AM Wide \/ OOP 4-4-1-1/);

    // Playbook guide path on slot 2 (index 1)
    const slot2PlaybookRes = buildOfflineTacticalBriefing({
      ...baseInput,
      selectedSavedTacticIndex: 1,
      userQuery: 'Explain mentoring and squad dynamics',
    });
    assert.match(
      slot2PlaybookRes.analysisMarkdown,
      /active save tactic: Slot 2 Counter · Slot 2\/3/,
    );

    // Live path with liveLastMatchTactic + out-of-range clamping
    const clampedRes = buildOfflineTacticalBriefing({
      ...baseInput,
      selectedSavedTacticIndex: 7,
      userQuery: 'Review my tactic formation',
    });
    assert.match(
      clampedRes.analysisMarkdown,
      /Active Save Tactic \(Slot 3 Low Block · Slot 3\/3\)/,
    );
  });

  it('R443: routes all six verified misrouted manager queries accurately and defaults unmapped save queries to full_briefing', () => {
    const players: PlayerRecord[] = [
      makePlayer({
        id: 'gk-1',
        name: 'Jan Keeper',
        position: 'GK',
        ability: 3.5,
        contractExpiryMonths: 3,
      }),
      makePlayer({
        id: 'st-1',
        name: 'Lars Striker',
        position: 'ST',
        ability: 4.0,
        status: 'Injured',
      }),
    ];

    assert.equal(
      classifyOfflineBriefingIntent('How do our finances look?', null, players),
      'form_and_finances',
    );
    assert.equal(
      classifyOfflineBriefingIntent('How do I handle expiring contracts?', null, players),
      'contracts_and_transfers',
    );
    assert.equal(
      classifyOfflineBriefingIntent('Should I hire a set-piece coach?', null, players),
      'staff_review',
    );
    assert.equal(
      classifyOfflineBriefingIntent('Should we rotate for the next match?', null, players),
      'injuries_and_availability',
    );
    assert.equal(
      classifyOfflineBriefingIntent('Who do we play next?', null, players),
      'fixture_run_in_and_opponent',
    );
    assert.equal(
      classifyOfflineBriefingIntent('Give me your general take on the mood here', null, players),
      'full_briefing',
    );

    const baseInput = {
      clubName: 'KVV Zelzate',
      saveDate: '2027-02-14',
      nextFixture: 'Jong Cercle (A)',
      leagueStandingSub: '3rd in 1e Nationale',
      wageSpend: '€18,400 p/w',
      balance: '€245,000',
      players,
      matches: [],
    };

    const nextFixtureRes = buildOfflineTacticalBriefing({
      ...baseInput,
      userQuery: 'Who do we play next?',
    });
    assert.match(nextFixtureRes.screenDetected, /Fixture Run-In & Opponent Scouting/);
    assert.match(nextFixtureRes.analysisMarkdown, /Next Fixture:\*\* Jong Cercle \(A\)/);

    const rotateRes = buildOfflineTacticalBriefing({
      ...baseInput,
      userQuery: 'Should we rotate for the next match?',
    });
    assert.match(rotateRes.screenDetected, /Injuries & Availability/);
    assert.match(rotateRes.analysisMarkdown, /Lars Striker/);

    const screenshotRes = buildOfflineTacticalBriefing({
      ...baseInput,
      userQuery: 'Analyse this screenshot',
      attachedImageCount: 1,
      fallbackReason: 'Live AI Analyst is unavailable right now',
    });
    assert.equal(screenshotRes.screenDetected, 'Offline Briefing — Screenshot Unavailable Offline');
    assert.match(
      screenshotRes.analysisMarkdown,
      /cannot be inspected while Live AI Analyst is offline/i,
    );
    assert.doesNotMatch(screenshotRes.analysisMarkdown, /Dual-Phase Tactics:/i);

    const saveQueryWithScreenshotRes = buildOfflineTacticalBriefing({
      ...baseInput,
      userQuery: 'How do our finances look?',
      attachedImageCount: 2,
    });
    assert.match(saveQueryWithScreenshotRes.screenDetected, /Form & Finances/);
    assert.match(
      saveQueryWithScreenshotRes.analysisMarkdown,
      /2 attached screenshots cannot be inspected offline/i,
    );
    assert.match(saveQueryWithScreenshotRes.analysisMarkdown, /€245,000/);
  });

  it('R443: hydrates custom active Personal Playbook and logged shortlist Agent Quotes safely from browser storage', () => {
    const originalGlobalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const hasWindow = typeof window !== 'undefined';
    const originalWindowDescriptor = hasWindow
      ? Object.getOwnPropertyDescriptor(window, 'localStorage')
      : undefined;
    const store = new Map<string, string>();
    const mockStorage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
      clear: () => {
        store.clear();
      },
      key: (index: number) => Array.from(store.keys())[index] ?? null,
      get length() {
        return store.size;
      },
    };

    const defineBothLocalStorages = (descriptor: PropertyDescriptor) => {
      Object.defineProperty(globalThis, 'localStorage', descriptor);
      if (hasWindow) {
        Object.defineProperty(window, 'localStorage', descriptor);
      }
    };

    defineBothLocalStorages({
      configurable: true,
      writable: true,
      value: mockStorage,
    });

    try {
      store.set(
        PERSONAL_PLAYBOOK_STORAGE_KEY,
        JSON.stringify({
          version: 1,
          activePlaybookId: 'custom-zelzate-press',
          customPlaybooks: [
            {
              id: 'custom-zelzate-press',
              name: 'Zelzate High-Octane 4-2-3-1',
              subtitle: 'Custom pressing blueprint',
              source: 'custom',
              preferredShape: '4-2-3-1 DM AM Wide',
              playingStyle: 'Aggressive counter-press',
              clubAims: 'Promotion push',
              recruitmentPhilosophy: 'High work rate U23s',
              nonNegotiables: [
                'Always start two ball-winning DMs away from home',
                'Keep weekly wage cap below €2,000 p/w',
              ],
              rules: [],
              updatedAt: '2027-02-14',
            },
          ],
        }),
      );

      store.set(
        SHORTLIST_AGENT_QUOTES_KEY,
        JSON.stringify({
          '2002': {
            targetUid: 2002,
            interest: 'interested',
            dealType: 'free',
            quotedWagePw: 900,
            quotedFee: 0,
            updatedAt: '2027-02-14',
          },
        }),
      );

      const players: PlayerRecord[] = [
        makePlayer({ id: 'gk-1', name: 'Jan Keeper', position: 'GK', ability: 3.5 }),
        makePlayer({ id: 'mc-1', name: 'Bram Mid', position: 'MC', ability: 3.0 }),
      ];

      const trackedTargets = [
        {
          uid: 2002,
          name: 'Sander Quoted',
          primaryPosition: 'MC',
          secondaryPositions: ['DM'],
          age: 23,
          nationality: 'BEL',
          currentClub: 'Club Brugge',
          isFreeAgent: false,
          currentWagePw: 14000,
          demandedWageEur: 14000,
          transferValue: 2000000,
          expires: '2029-06-30',
          contractExpiryMonths: 28,
          personality: 'Professional',
          attributes: {
            pace: 14,
            stamina: 16,
            passing: 15,
            workRate: 16,
            tackling: 14,
            decisions: 14,
            jumpingReach: 12,
            finishing: 11,
          },
        },
      ];

      const baseInput = {
        clubName: 'KVV Zelzate',
        saveDate: '2027-02-14',
        nextFixture: 'Jong Cercle (A)',
        leagueStandingSub: '3rd',
        wageSpend: '€18,400 p/w',
        balance: '€245,000',
        players,
        matches: [],
        trackedTargets,
        hydratedFmSave: {
          canonicalBalanceNum: 245000,
          decodedPayload: {
            meta: {
              clubName: 'KVV Zelzate',
              managerName: 'Bobby Dean',
              gameDateDmy: '14/02/2027',
              gameDateIso: '2027-02-14',
              saveName: 'zelzate.fm',
            },
            finances: {
              balance: 245000,
              wagePayrollWeekly: 18400,
              wageBudgetWeekly: 20000,
              transferBudgetRemaining: 50000,
              currencySymbol: '€',
            },
            players: [],
            staff: [],
            playedMatches: [],
            upcomingFixtures: [],
          },
        } as never,
      };

      const tacticsRes = buildOfflineTacticalBriefing({
        ...baseInput,
        userQuery: 'Show my strongest IP/OOP lineup',
      });
      assert.match(tacticsRes.analysisMarkdown, /Zelzate High-Octane 4-2-3-1/);
      assert.match(tacticsRes.analysisMarkdown, /4-2-3-1 DM AM Wide/);
      assert.match(tacticsRes.analysisMarkdown, /Always start two ball-winning DMs away from home/);

      const playbookRes = buildOfflineTacticalBriefing({
        ...baseInput,
        userQuery: 'How does Tactical Effectiveness work in FM27?',
      });
      assert.match(playbookRes.analysisMarkdown, /Zelzate High-Octane 4-2-3-1/);
      assert.match(playbookRes.analysisMarkdown, /4-2-3-1 DM AM Wide/);

      const fullRes = buildOfflineTacticalBriefing({
        ...baseInput,
        userQuery: '',
      });
      assert.match(fullRes.analysisMarkdown, /Zelzate High-Octane 4-2-3-1/);

      const shortlistRes = buildOfflineTacticalBriefing({
        ...baseInput,
        userQuery: 'Who should I sign from my shortlist?',
      });
      assert.match(shortlistRes.screenDetected, /Shortlist & Recruitment/);
      assert.match(shortlistRes.analysisMarkdown, /1 budget-ready, 0 budget-blocked/);
      assert.match(shortlistRes.analysisMarkdown, /Sander Quoted/);
      assert.match(shortlistRes.analysisMarkdown, /agent-quoted wage/i);
      assert.match(shortlistRes.analysisMarkdown, /Interested · Free/i);

      // Guard against throwing browser storage
      defineBothLocalStorages({
        configurable: true,
        get() {
          throw new Error('Storage access denied');
        },
      });
      const resilientRes = buildOfflineTacticalBriefing({
        ...baseInput,
        userQuery: 'Who should I sign from my shortlist?',
      });
      assert.match(resilientRes.screenDetected, /Shortlist & Recruitment/);
      assert.match(resilientRes.analysisMarkdown, /Sander Quoted/);
    } finally {
      if (originalGlobalDescriptor) {
        Object.defineProperty(globalThis, 'localStorage', originalGlobalDescriptor);
      } else {
        delete (globalThis as { localStorage?: unknown }).localStorage;
      }
      if (hasWindow) {
        if (originalWindowDescriptor) {
          Object.defineProperty(window, 'localStorage', originalWindowDescriptor);
        } else {
          delete (window as { localStorage?: unknown }).localStorage;
        }
      }
    }
  });

  it('R443: inherits prior turn topic for short follow-up queries like "Names?" when priorTurnsForHistory is provided', () => {
    const players: PlayerRecord[] = [
      makePlayer({
        id: 'gk-1',
        name: 'Jan Keeper',
        position: 'GK',
        ability: 3.5,
        contractExpiryMonths: 4,
      }),
      makePlayer({
        id: 'st-1',
        name: 'Lars Striker',
        position: 'ST',
        ability: 4.0,
        status: 'Injured',
      }),
    ];

    const baseInput = {
      clubName: 'KVV Zelzate',
      saveDate: '2027-02-14',
      nextFixture: 'Jong Cercle (A)',
      leagueStandingSub: '3rd',
      wageSpend: '€18,400 p/w',
      balance: '€245,000',
      players,
      matches: [],
    };

    const followUpFromAssistant = buildOfflineTacticalBriefing({
      ...baseInput,
      userQuery: 'Names?',
      priorTurnsForHistory: [
        {
          id: 'u-1',
          role: 'user',
          userText: 'How do I handle expiring contracts?',
        },
        {
          id: 'a-1',
          role: 'assistant',
          screenDetected: 'Local Briefing — Contracts & Transfers',
          analysisMarkdown: '### KVV Zelzate — Contract, Loan & Transfer Audit',
        },
      ],
    });
    assert.match(followUpFromAssistant.screenDetected, /Contracts & Transfers/);
    assert.match(followUpFromAssistant.analysisMarkdown, /Jan Keeper/);

    const followUpFromUser = buildOfflineTacticalBriefing({
      ...baseInput,
      userQuery: 'Who?',
      priorTurnsForHistory: [
        {
          id: 'u-2',
          role: 'user',
          userText: 'Should we rotate for the next match?',
        },
      ],
    });
    assert.match(followUpFromUser.screenDetected, /Injuries & Availability/);
    assert.match(followUpFromUser.analysisMarkdown, /Lars Striker/);
  });

  it('R445: resolves currency from hydrated save labels and balance/wage strings and emits zero £ on EUR/USD expiring-contracts briefings', () => {
    const players: PlayerRecord[] = [
      makePlayer({
        id: 'gk-1',
        name: 'Jan Keeper',
        position: 'GK',
        ability: 3.5,
        wagePw: 1200,
        expires: '2027-06-30',
        contractExpiryMonths: 4,
      }),
      makePlayer({
        id: 'mc-1',
        name: 'Bram Mid',
        position: 'MC',
        ability: 3.0,
        wagePw: 950,
        expires: '2027-06-30',
        contractExpiryMonths: 4,
      }),
      makePlayer({
        id: 'st-1',
        name: 'Lars Striker',
        position: 'ST',
        ability: 3.8,
        wagePw: 1500,
        expires: '2029-06-30',
        contractExpiryMonths: 28,
      }),
    ];

    for (const sym of ['€', '$'] as const) {
      // 1. Direct EUR/USD save balance and wageSpend strings
      const directRes = buildOfflineTacticalBriefing({
        clubName: 'KVV Zelzate',
        saveDate: '2027-02-14',
        nextFixture: 'Jong Cercle (A)',
        leagueStandingSub: '3rd',
        wageSpend: `${sym}8.66K/wk`,
        balance: `-${sym}631K`,
        players,
        matches: [],
        hydratedFmSave: {
          canonicalBalanceNum: -631_000,
          balanceLabel: `-${sym}631K`,
          wageComplianceLabel: `${sym}8.66K/wk`,
          decodedPayload: {
            finances: {
              balance: -631_000,
              wagePayrollWeekly: 8660,
              wageBudgetWeekly: 8000,
              transferBudgetRemaining: 0,
            },
          },
        } as never,
        userQuery: 'How should we handle expiring contracts?',
      });
      assert.match(directRes.screenDetected, /Contracts & Transfers/);
      assert.equal(
        directRes.analysisMarkdown.includes('£'),
        false,
        `Offline contracts briefing leaked £ for ${sym}:\n${directRes.analysisMarkdown}`,
      );
      assert.ok(
        directRes.analysisMarkdown.includes(sym),
        `Expected ${sym} in offline contracts briefing`,
      );

      // 2. Hydrated save labels carry currency even when top-level balance/wageSpend are blank
      const hydratedOnlyRes = buildOfflineTacticalBriefing({
        clubName: 'KVV Zelzate',
        saveDate: '2027-02-14',
        nextFixture: 'Jong Cercle (A)',
        leagueStandingSub: '3rd',
        wageSpend: '--',
        balance: '--',
        players,
        matches: [],
        hydratedFmSave: {
          canonicalBalanceNum: -631_000,
          balanceLabel: `-${sym}631K`,
          wageComplianceLabel: `${sym}8.66K/wk`,
        } as never,
        userQuery: 'How should we handle expiring contracts?',
      });
      assert.equal(
        hydratedOnlyRes.analysisMarkdown.includes('£'),
        false,
        `Hydrated-label offline briefing leaked £ for ${sym}`,
      );
      assert.ok(hydratedOnlyRes.analysisMarkdown.includes(sym));
    }
  });

  it('R493: gates empty-save playbook replies strictly on playbook_guide and returns Awaiting .fm Save for save-domain queries', () => {
    const emptyBase = {
      clubName: '--',
      saveDate: '--',
      nextFixture: '--',
      leagueStandingSub: '--',
      wageSpend: '--',
      balance: '--',
      players: [] as PlayerRecord[],
      matches: [],
    };

    for (const saveQuery of [
      'Who are our best strikers?',
      'What is our club balance and wage spend?',
      'Who is injured right now?',
      'Review our backroom coaching staff',
      'Which expiring contracts should I renew?',
    ]) {
      const res = buildOfflineTacticalBriefing({
        ...emptyBase,
        userQuery: saveQuery,
      });
      assert.equal(
        res.screenDetected,
        'Offline Briefing — Awaiting .fm Save',
        `Empty save query "${saveQuery}" must return Awaiting .fm Save`,
      );
      assert.deepEqual(res.sourceCitations, ['Hub · Auto-Sync']);
    }

    const mechanicsRes = buildOfflineTacticalBriefing({
      ...emptyBase,
      userQuery: 'Explain how Dual-Phase IP/OOP tactics work in FM27',
    });
    assert.match(mechanicsRes.screenDetected, /Local Briefing — Playbook/);
    assert.deepEqual(mechanicsRes.sourceCitations, ['Knowledge Base']);
  });

  it('R493: routes opponent scouting, player scout reports, signing affordability, aerial recruitment, fixture run-in, training, morale, and staff scouting accurately', () => {
    const players: PlayerRecord[] = [
      makePlayer({ id: 'gk-1', name: 'Jan Keeper', position: 'GK' }),
      makePlayer({ id: 'st-1', name: 'Mbey Epolo', position: 'ST' }),
    ];

    assert.equal(
      classifyOfflineBriefingIntent('Scout our next opponent', null, players),
      'fixture_run_in_and_opponent',
    );
    assert.equal(
      classifyOfflineBriefingIntent('Give me an opponent scouting report', null, players),
      'fixture_run_in_and_opponent',
    );
    assert.equal(
      classifyOfflineBriefingIntent('Give me a scout report on Mbey Epolo', null, players),
      'player_evaluation',
    );
    assert.equal(
      classifyOfflineBriefingIntent('Can we afford any new signings?', null, players),
      'form_and_finances',
    );
    assert.equal(
      classifyOfflineBriefingIntent('Do we have the budget for new signings?', null, players),
      'form_and_finances',
    );
    assert.equal(
      classifyOfflineBriefingIntent(
        'Find an aerial threat striker on the shortlist',
        null,
        players,
      ),
      'shortlist_and_recruitment',
    );
    assert.equal(
      classifyOfflineBriefingIntent('Scout an aerial threat striker for us', null, players),
      'shortlist_and_recruitment',
    );
    assert.equal(
      classifyOfflineBriefingIntent('How tough is our upcoming fixture run-in?', null, players),
      'fixture_run_in_and_opponent',
    );
    assert.equal(
      classifyOfflineBriefingIntent('What should our weekly training focus be?', null, players),
      'training_focus',
    );
    assert.equal(
      classifyOfflineBriefingIntent(
        'How is squad morale and our playing-time promises?',
        null,
        players,
      ),
      'morale_and_promises',
    );
    assert.equal(
      classifyOfflineBriefingIntent('Should I hire a chief scout?', null, players),
      'staff_review',
    );
    assert.equal(
      classifyOfflineBriefingIntent(
        'Audit our scouting staff and backroom coverage',
        null,
        players,
      ),
      'staff_review',
    );
    // Set pieces still routes cleanly when not asking about recruitment/shortlist
    assert.equal(
      classifyOfflineBriefingIntent('Who is our biggest aerial threat on corners?', null, players),
      'set_pieces',
    );
  });

  it('R493: matches plural position terms and preserves RB filter and Pace sort across a two-turn shortlist follow-up', () => {
    const players: PlayerRecord[] = [
      makePlayer({ id: 'gk-1', name: 'Jan Keeper', position: 'GK', ability: 3.5 }),
      makePlayer({ id: 'dr-1', name: 'Bram Incumbent', position: 'DR', ability: 3.0 }),
    ];

    const trackedTargets = [
      {
        uid: 3001,
        name: 'Slow Centre-Back',
        primaryPosition: 'DC',
        secondaryPositions: [],
        age: 24,
        nationality: 'BEL',
        currentClub: 'Lokeren',
        isFreeAgent: true,
        currentWagePw: 500,
        demandedWageEur: 500,
        transferValue: 0,
        expires: '2027-06-30',
        contractExpiryMonths: 0,
        personality: 'Professional',
        attributes: { pace: 11, stamina: 14, jumpingReach: 16, tackling: 15 },
      },
      {
        uid: 3002,
        name: 'Turbo Right-Back',
        primaryPosition: 'DR',
        secondaryPositions: ['WBR'],
        age: 21,
        nationality: 'BEL',
        currentClub: 'Beveren',
        isFreeAgent: true,
        currentWagePw: 600,
        demandedWageEur: 600,
        transferValue: 0,
        expires: '2027-06-30',
        contractExpiryMonths: 0,
        personality: 'Driven',
        attributes: { pace: 17, stamina: 15, tackling: 13, crossing: 13 },
      },
      {
        uid: 3003,
        name: 'Steady Right-Back',
        primaryPosition: 'DR',
        secondaryPositions: [],
        age: 23,
        nationality: 'BEL',
        currentClub: 'Deinze',
        isFreeAgent: true,
        currentWagePw: 550,
        demandedWageEur: 550,
        transferValue: 0,
        expires: '2027-06-30',
        contractExpiryMonths: 0,
        personality: 'Professional',
        attributes: { pace: 13, stamina: 15, tackling: 14, crossing: 12 },
      },
      {
        uid: 3004,
        name: 'Rapid Left-Back',
        primaryPosition: 'DL',
        secondaryPositions: ['WBL'],
        age: 22,
        nationality: 'BEL',
        currentClub: 'Lierse',
        isFreeAgent: true,
        currentWagePw: 600,
        demandedWageEur: 600,
        transferValue: 0,
        expires: '2027-06-30',
        contractExpiryMonths: 0,
        personality: 'Professional',
        attributes: { pace: 16, stamina: 15, tackling: 13 },
      },
      {
        uid: 3005,
        name: 'Agile Keeper',
        primaryPosition: 'GK',
        secondaryPositions: [],
        age: 23,
        nationality: 'BEL',
        currentClub: 'Aalst',
        isFreeAgent: true,
        currentWagePw: 500,
        demandedWageEur: 500,
        transferValue: 0,
        expires: '2027-06-30',
        contractExpiryMonths: 0,
        personality: 'Professional',
        attributes: { reflexes: 15, handling: 14 },
      },
    ];

    const baseInput = {
      clubName: 'KVV Zelzate',
      saveDate: '2027-02-14',
      nextFixture: 'Jong Cercle (A)',
      leagueStandingSub: '3rd',
      wageSpend: '€18,400 p/w',
      balance: '€245,000',
      players,
      matches: [],
      trackedTargets,
    };

    // Turn 1: plural "right-backs" + "fast" (Pace)
    const turn1 = buildOfflineTacticalBriefing({
      ...baseInput,
      userQuery: 'Show me fast right-backs on my shortlist',
    });
    assert.match(turn1.screenDetected, /Shortlist & Recruitment/);
    assert.match(turn1.analysisMarkdown, /Filtered for \*\*RB\*\*/);
    assert.match(turn1.analysisMarkdown, /Sorted by Requested Attribute:\*\* Pace/);
    assert.ok(
      turn1.analysisMarkdown.indexOf('Turbo Right-Back') <
        turn1.analysisMarkdown.indexOf('Steady Right-Back'),
      'Turn 1 must sort faster RB ahead of slower RB',
    );
    assert.doesNotMatch(turn1.analysisMarkdown, /Slow Centre-Back/);

    // Turn 2: short follow-up "More details?" keeps RB filter and Pace sort via prior user turn
    const turn2 = buildOfflineTacticalBriefing({
      ...baseInput,
      userQuery: 'More details?',
      priorTurnsForHistory: [
        {
          id: 'u-rb-1',
          role: 'user',
          userText: 'Show me fast right-backs on my shortlist',
        },
        {
          id: 'a-rb-1',
          role: 'assistant',
          screenDetected: turn1.screenDetected,
          analysisMarkdown: turn1.analysisMarkdown,
        },
      ],
    });
    assert.match(turn2.screenDetected, /Shortlist & Recruitment/);
    assert.match(turn2.analysisMarkdown, /Filtered for \*\*RB\*\*/);
    assert.match(turn2.analysisMarkdown, /Sorted by Requested Attribute:\*\* Pace/);
    assert.ok(
      turn2.analysisMarkdown.indexOf('Turbo Right-Back') <
        turn2.analysisMarkdown.indexOf('Steady Right-Back'),
      'Turn 2 follow-up must preserve RB filter and Pace sort',
    );
    assert.doesNotMatch(turn2.analysisMarkdown, /Slow Centre-Back/);

    // Verify other plural position buckets: left-backs, centre-backs, goalkeepers, right wing-backs
    const lbRes = buildOfflineTacticalBriefing({
      ...baseInput,
      userQuery: 'Show me left-backs on my shortlist',
    });
    assert.match(lbRes.analysisMarkdown, /Filtered for \*\*LB\*\*/);
    assert.match(lbRes.analysisMarkdown, /Rapid Left-Back/);

    const cbRes = buildOfflineTacticalBriefing({
      ...baseInput,
      userQuery: 'Show me centre-backs on my shortlist',
    });
    assert.match(cbRes.analysisMarkdown, /Filtered for \*\*CB\*\*/);
    assert.match(cbRes.analysisMarkdown, /Slow Centre-Back/);

    const gkRes = buildOfflineTacticalBriefing({
      ...baseInput,
      userQuery: 'Show me goalkeepers on my shortlist',
    });
    assert.match(gkRes.analysisMarkdown, /Filtered for \*\*GK\*\*/);
    assert.match(gkRes.analysisMarkdown, /Agile Keeper/);

    const wbRes = buildOfflineTacticalBriefing({
      ...baseInput,
      userQuery: 'Show me right wing-backs on my shortlist',
    });
    assert.match(wbRes.analysisMarkdown, /Filtered for \*\*RB\*\*/);
  });

  it('R493: surfaces R448 fixture run-in, opponent standing, and Full Sync nextOpponentScout vs Fast Sync note', () => {
    const players: PlayerRecord[] = [
      makePlayer({ id: 'gk-1', name: 'Jan Keeper', position: 'GK', positionRatings: { GK: 20 } }),
      makePlayer({
        id: 'st-1',
        name: 'Lars Striker',
        position: 'ST',
        positionRatings: { ST: 20 },
        attributes: {
          pace: 16,
          acceleration: 15,
          passing: 13,
          vision: 13,
          firstTouch: 14,
          technique: 14,
          tackling: 8,
          marking: 7,
          positioning: 9,
          jumpingReach: 14,
          heading: 14,
          bravery: 13,
          stamina: 15,
          strength: 14,
          balance: 14,
          agility: 14,
          naturalFitness: 15,
          decisions: 14,
          anticipation: 14,
          composure: 14,
          concentration: 13,
          workRate: 15,
          teamwork: 14,
        },
      }),
    ];

    const upcomingFixtures = [
      {
        dateIso: '2027-02-17',
        dateDmy: '17/02/2027',
        competition: 'Eerste Nationale VV',
        opponent: 'Jong Cercle',
        venue: 'A' as const,
      },
      {
        dateIso: '2027-02-20',
        dateDmy: '20/02/2027',
        competition: 'Eerste Nationale VV',
        opponent: 'KVK Ninove',
        venue: 'H' as const,
      },
      {
        dateIso: '2027-02-27',
        dateDmy: '27/02/2027',
        competition: 'Eerste Nationale VV',
        opponent: 'KSC Lokeren',
        venue: 'A' as const,
      },
    ];

    const leagueStanding = {
      competitionName: 'Eerste Nationale VV',
      position: 3,
      totalTeams: 16,
      points: 42,
      played: 21,
      nextOpponentStanding: {
        clubName: 'Jong Cercle',
        position: 2,
        points: 45,
        played: 21,
        goalDiff: 18,
      },
      rows: [
        {
          clubUid: 10,
          clubName: 'Jong Cercle',
          position: 2,
          played: 21,
          won: 14,
          drawn: 3,
          lost: 4,
          goalsFor: 38,
          goalsAgainst: 20,
          goalDifference: 18,
          points: 45,
        },
        {
          clubUid: 11,
          clubName: 'KVK Ninove',
          position: 14,
          played: 21,
          won: 5,
          drawn: 6,
          lost: 10,
          goalsFor: 20,
          goalsAgainst: 32,
          goalDifference: -12,
          points: 21,
        },
      ],
    };

    // 1. Full Sync save with nextOpponentScout
    const fullSyncRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '14/02/2027',
      nextFixture: 'Jong Cercle (A)',
      leagueStandingSub: '3rd',
      wageSpend: '€18,400 p/w',
      balance: '€245,000',
      players,
      matches: [],
      userQuery: 'Scout our next opponent and check our fixture run-in',
      hydratedFmSave: {
        decodedPayload: {
          meta: { clubName: 'KVV Zelzate', managerName: 'Bobby Dean', gameDateDmy: '14/02/2027' },
          upcomingFixtures,
          leagueStanding,
          nextOpponentScout: {
            clubUid: 10,
            clubName: 'Jong Cercle',
            last5Results: [
              {
                dateIso: '2027-02-10',
                dateDmy: '10/02/2027',
                competition: 'Eerste Nationale VV',
                opponent: 'KVK Ninove',
                venue: 'H',
                result: 'W',
                score: '2-0',
              },
              {
                dateIso: '2027-02-03',
                dateDmy: '03/02/2027',
                competition: 'Eerste Nationale VV',
                opponent: 'KSC Lokeren',
                venue: 'A',
                result: 'D',
                score: '1-1',
              },
            ],
            absences: [
              {
                playerUid: 501,
                playerName: 'Daan Winger',
                position: 'AMR',
                kind: 'injured',
                detail: 'Hamstring Strain',
                expectedReturn: '2 weeks',
              },
            ],
            outfieldAttributes: {
              pace: 13.5,
              passing: 12.2,
              defending: 11.4,
              aerial: 12.0,
              physical: 13.0,
              mental: 12.5,
              sampleSize: 18,
            },
            source: 'full_sync',
          },
        },
      } as never,
    });

    assert.equal(fullSyncRes.screenDetected, 'Local Briefing — Fixture Run-In & Opponent Scouting');
    assert.match(fullSyncRes.analysisMarkdown, /Opponent Standing:\*\* Jong Cercle \(#2, 45 pts/);
    assert.match(fullSyncRes.analysisMarkdown, /Jong Cercle Last 2 Form \(1W-1D-0L\)/);
    assert.match(fullSyncRes.analysisMarkdown, /Daan Winger \(AMR, injured: Hamstring Strain/);
    assert.match(
      fullSyncRes.analysisMarkdown,
      /Outfield Attribute Comparison \(KVV Zelzate XI vs Jong Cercle/,
    );
    assert.match(fullSyncRes.analysisMarkdown, /Pace: 15\.5 vs 13\.5 \(\+2\.0\)/);
    assert.match(fullSyncRes.analysisMarkdown, /Fixture Run-In \(3 upcoming\):/);
    assert.match(fullSyncRes.analysisMarkdown, /Congested \(3d rest\)/);
    assert.doesNotMatch(fullSyncRes.analysisMarkdown, /Fast Sync Note/);

    // 2. Fast Sync save without nextOpponentScout
    const fastSyncRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '14/02/2027',
      nextFixture: 'Jong Cercle (A)',
      leagueStandingSub: '3rd',
      wageSpend: '€18,400 p/w',
      balance: '€245,000',
      players,
      matches: [],
      userQuery: 'Scout our next opponent',
      hydratedFmSave: {
        fastSync: true,
        decodedPayload: {
          meta: { clubName: 'KVV Zelzate', managerName: 'Bobby Dean', gameDateDmy: '14/02/2027' },
          upcomingFixtures,
          leagueStanding,
          nextOpponentScout: null,
        },
      } as never,
    });

    assert.equal(fastSyncRes.screenDetected, 'Local Briefing — Fixture Run-In & Opponent Scouting');
    assert.match(fastSyncRes.analysisMarkdown, /Fast Sync Note:/);
    assert.match(fastSyncRes.analysisMarkdown, /Run a Full Sync decode/i);
    assert.match(fastSyncRes.analysisMarkdown, /Opponent Standing:\*\* Jong Cercle/);
    assert.match(fastSyncRes.analysisMarkdown, /Fixture Run-In \(3 upcoming\):/);
  });

  it('R493: builds dedicated training_focus and morale_and_promises briefings using decoded save state', () => {
    const players: PlayerRecord[] = [
      makePlayer({
        id: 'gk-1',
        name: 'Jan Keeper',
        position: 'GK',
        rawMorale: 18,
        morale: 'Superb',
        isCaptain: true,
        sharpness: 60,
      }),
      makePlayer({
        id: 'st-1',
        name: 'Lars Striker',
        position: 'ST',
        rawMorale: 6,
        morale: 'Fairly Poor',
        sharpness: 85,
      }),
    ];

    const trainingRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '14/02/2027',
      nextFixture: 'Jong Cercle (A)',
      leagueStandingSub: '3rd',
      wageSpend: '€18,400 p/w',
      balance: '€245,000',
      players,
      matches: [],
      userQuery: 'What should our weekly training focus be?',
    });
    assert.equal(trainingRes.screenDetected, 'Local Briefing — Weekly Training Focus');
    assert.match(trainingRes.analysisMarkdown, /Jan Keeper \(60%\)/);
    assert.match(
      trainingRes.analysisMarkdown,
      /Build Up, Chance Creation, and Pressing Intensity|Post-Match Recovery \+ Rest/,
    );

    const moraleRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '14/02/2027',
      nextFixture: 'Jong Cercle (A)',
      leagueStandingSub: '3rd',
      wageSpend: '€18,400 p/w',
      balance: '€245,000',
      players,
      matches: [],
      liveGovernance: {
        playerPromiseAudits: [
          {
            playerId: 'st-1',
            playerName: 'Lars Striker',
            position: 'ST',
            promisedPlayingTime: 'Regular Starter',
            minutesPlayed: 180,
            actualMinutesSharePct: 18,
            status: 'at_risk',
            note: 'Low minutes',
          },
        ],
      } as never,
      userQuery: 'How is squad morale and playing-time promises?',
    });
    assert.equal(moraleRes.screenDetected, 'Local Briefing — Squad Morale & Promises');
    assert.match(moraleRes.analysisMarkdown, /Decoded Squad Morale \(2 players\)/);
    assert.match(moraleRes.analysisMarkdown, /Lars Striker \(ST, Fairly Poor\)/);
    assert.match(moraleRes.analysisMarkdown, /Priority Promise Risks:\*\* Lars Striker/);
    assert.match(moraleRes.analysisMarkdown, /Jan Keeper \(Captain\)/);
  });

  it('R493 contract: every OfflineBriefingIntent emits only canonical ANALYST_CITATION_SECTIONS and populates accuracyWarnings on legacy FM24 roles', () => {
    const canonicalSet = new Set<string>(ANALYST_CITATION_SECTIONS);
    const cleanPlayers: PlayerRecord[] = [
      makePlayer({
        id: 'gk-1',
        name: 'Jan Keeper',
        position: 'GK',
        positionRatings: { GK: 20 },
        contractExpiryMonths: 4,
      }),
      makePlayer({
        id: 'st-1',
        name: 'Mbey Epolo',
        position: 'ST',
        positionRatings: { ST: 20 },
        status: 'Injured',
      }),
    ];

    const intentQueries: Record<OfflineBriefingIntent, string> = {
      player_evaluation: 'Evaluate Mbey Epolo',
      shortlist_and_recruitment: 'Who should I sign from my shortlist?',
      staff_review: 'Review my backroom coaching staff',
      tactics_and_xi: 'Show my strongest IP/OOP lineup',
      contracts_and_transfers: 'Which expiring contracts should I renew vs. release?',
      injuries_and_availability: 'Who is injured or suspended for the next match?',
      fixture_run_in_and_opponent: 'Scout our next opponent and fixture run-in',
      training_focus: 'What should our weekly training focus be?',
      morale_and_promises: 'How is squad morale and playing-time promises?',
      set_pieces: 'Who should take our corners and set pieces?',
      form_and_finances: 'How are our finances and league standing?',
      playbook_guide: 'How does Tactical Effectiveness work in FM27?',
      full_briefing: '',
    };

    const baseInput = {
      clubName: 'KVV Zelzate',
      saveDate: '14/02/2027',
      nextFixture: 'Jong Cercle (A)',
      leagueStandingSub: '3rd',
      wageSpend: '€18,400 p/w',
      balance: '€245,000',
      players: cleanPlayers,
      matches: [],
    };

    for (const [expectedIntent, query] of Object.entries(intentQueries) as Array<
      [OfflineBriefingIntent, string]
    >) {
      assert.equal(
        classifyOfflineBriefingIntent(query, null, cleanPlayers),
        expectedIntent,
        `Contract query "${query}" must classify as ${expectedIntent}`,
      );
      const res = buildOfflineTacticalBriefing({ ...baseInput, userQuery: query });
      assert.ok(
        res.sourceCitations.length > 0,
        `Intent ${expectedIntent} must return at least one citation`,
      );
      for (const citation of res.sourceCitations) {
        assert.ok(
          canonicalSet.has(citation),
          `Intent ${expectedIntent} emitted non-canonical citation "${citation}"`,
        );
      }
    }

    // Also verify screenshot-unavailable and empty-save paths emit only canonical citations
    const screenshotRes = buildOfflineTacticalBriefing({
      ...baseInput,
      userQuery: 'Analyse this screenshot',
      attachedImageCount: 1,
    });
    for (const citation of screenshotRes.sourceCitations) {
      assert.ok(
        canonicalSet.has(citation),
        `Screenshot-unavailable path emitted non-canonical citation "${citation}"`,
      );
    }

    // Verify accuracyWarnings is populated when a legacy FM24 role appears in player records
    const legacyRolePlayers: PlayerRecord[] = [
      makePlayer({
        id: 'mc-legacy',
        name: 'Legacy Midfielder',
        position: 'MC',
        ipRole: 'Mezzala',
        oopRole: 'Central Midfielder',
      }),
    ];
    const flaggedRes = buildOfflineTacticalBriefing({
      ...baseInput,
      players: legacyRolePlayers,
      userQuery: 'Evaluate Legacy Midfielder',
    });
    assert.ok(
      Array.isArray(flaggedRes.accuracyWarnings) && flaggedRes.accuracyWarnings.length > 0,
      'Expected accuracyWarnings when legacy FM24 role "Mezzala" appears in offline briefing',
    );
    assert.ok(
      flaggedRes.accuracyWarnings.some((w) => /Mezzala/i.test(w)),
      `Expected Mezzala warning, got: ${JSON.stringify(flaggedRes.accuracyWarnings)}`,
    );
  });

  it('R541: preserves targeted intent outputs, accented/hyphenated/apostrophe name matching without substring false positives, and single-pass dual-ban classification', () => {
    const squad: PlayerRecord[] = [
      makePlayer({
        id: 'p-accent',
        uid: 501,
        name: 'José Ángel',
        position: 'DL',
        ability: 4.0,
        attributes: { jumpingReach: 12, corners: 16, pace: 15, acceleration: 15, tackling: 14 },
        preferredFoot: 'Left',
      }),
      makePlayer({
        id: 'p-hyphen',
        uid: 502,
        name: 'Allan Saint-Maximin',
        position: 'AML',
        ability: 4.5,
      }),
      makePlayer({
        id: 'p-apostrophe',
        uid: 503,
        name: "Liam O'Neill",
        position: 'MC',
        ability: 3.5,
      }),
      makePlayer({
        id: 'p-dual-ban',
        uid: 504,
        name: 'Joris Vermeulen',
        position: 'DC',
        ability: 4.0,
        attributes: { jumpingReach: 17, pace: 13, acceleration: 13, tackling: 15 },
        activeSuspensions: [
          {
            playerUid: 504,
            playerName: 'Joris Vermeulen',
            competitionName: 'Eerste Nationale VV',
            scope: 'league',
            reason: 'Yellow Card Accumulation',
            matchesRemaining: 1,
          },
          {
            playerUid: 504,
            playerName: 'Joris Vermeulen',
            competitionName: 'Croky Cup',
            scope: 'cup',
            reason: 'Red Card',
            matchesRemaining: 1,
          },
        ],
      }),
      makePlayer({
        id: 'p-other-ban',
        uid: 505,
        name: 'Bram Peeters',
        position: 'ST',
        ability: 3.5,
        activeSuspensions: [
          {
            playerUid: 505,
            playerName: 'Bram Peeters',
            competitionName: 'Croky Cup',
            scope: 'cup',
            reason: 'Red Card',
            matchesRemaining: 1,
          },
        ],
      }),
    ];

    const baseInput = {
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: '18/09/2027 vs KVK Ninove (H)',
      leagueStandingSub: '2nd in Eerste Nationale VV',
      wageSpend: '€18,400 p/w',
      balance: '€245,000',
      players: squad,
      matches: [],
      hydratedFmSave: {
        decodedPayload: {
          meta: {
            clubName: 'KVV Zelzate',
            managerName: 'Bobby Dean',
            gameDateDmy: '15/09/2027',
            gameDateIso: '2027-09-15',
            saveName: 'r541.fm',
          },
          players: [],
          staff: [],
          playedMatches: [],
          upcomingFixtures: [
            {
              dateDmy: '18/09/2027',
              competition: 'Eerste Nationale VV',
              opponent: 'KVK Ninove',
              venue: 'H',
            },
          ],
        },
      } as never,
    };

    // Accented full name, hyphenated surname, apostrophe surname, and unique surname all match
    assert.equal(
      classifyOfflineBriefingIntent('Evaluate jose angel', null, squad),
      'player_evaluation',
    );
    assert.equal(
      classifyOfflineBriefingIntent('Should we start Saint-Maximin?', null, squad),
      'player_evaluation',
    );
    assert.equal(
      classifyOfflineBriefingIntent("Check O'Neill's form", null, squad),
      'player_evaluation',
    );
    assert.equal(
      classifyOfflineBriefingIntent('How is Vermeulen doing?', null, squad),
      'player_evaluation',
    );

    // Partial substrings must NOT trigger false player_evaluation hits
    assert.notEqual(
      classifyOfflineBriefingIntent('Our angelical finances look strong', null, squad),
      'player_evaluation',
    );
    assert.notEqual(
      classifyOfflineBriefingIntent('Check maximum wage budget', null, squad),
      'player_evaluation',
    );

    // Targeted intents return exact sections, citations, and metrics
    const finRes = buildOfflineTacticalBriefing({
      ...baseInput,
      userQuery: 'How are our finances and wage spend looking?',
    });
    assert.equal(finRes.screenDetected, 'Local Briefing — Form & Finances');
    assert.deepEqual(finRes.sourceCitations, [
      'Hub · Live Club Snapshot',
      'Hub · Finances',
      'Matches · Match Log',
    ]);
    assert.equal(finRes.chronicleOutcomeMetric, '2nd in Eerste Nationale VV');
    assert.match(finRes.analysisMarkdown, /€245,000/);

    const staffRes = buildOfflineTacticalBriefing({
      ...baseInput,
      userQuery: 'Review our backroom coaching staff',
    });
    assert.equal(staffRes.screenDetected, 'Local Briefing — Backroom Staff Review');
    assert.deepEqual(staffRes.sourceCitations, ['Staff · Directory']);
    assert.equal(staffRes.chronicleOutcomeMetric, 'No Staff Loaded');

    const spRes = buildOfflineTacticalBriefing({
      ...baseInput,
      userQuery: 'Who should take our corners and set pieces?',
    });
    assert.equal(spRes.screenDetected, 'Local Briefing — Set Pieces');
    assert.match(spRes.analysisMarkdown, /Joris Vermeulen \(JR 17\)/);
    assert.match(spRes.chronicleOutcomeMetric, /Aerial Threats/);

    // Dual-banned player appears ONLY in nextMatchBanned, while cup-only player appears in otherCompBanned
    const availRes = buildOfflineTacticalBriefing({
      ...baseInput,
      userQuery: 'Who is injured or suspended for the next match?',
    });
    assert.equal(availRes.screenDetected, 'Local Briefing — Injuries & Availability');
    assert.match(availRes.analysisMarkdown, /Suspended for Next Match \(1\):\*\* Joris Vermeulen/);
    assert.match(
      availRes.analysisMarkdown,
      /Other-Comp Bans Only \(Eligible Next Match\): Bram Peeters/,
    );
    assert.doesNotMatch(
      availRes.analysisMarkdown,
      /Other-Comp Bans Only \(Eligible Next Match\):[^*]*Joris Vermeulen/,
    );
  });

  it('R552: routes opponent/opposition injury, suspension, ban, and absence queries to fixture_run_in_and_opponent while preserving own-squad rotation/availability routing', () => {
    const players: PlayerRecord[] = [
      makePlayer({ id: 'gk-1', name: 'Jan Keeper', position: 'GK' }),
      makePlayer({ id: 'st-1', name: 'Lars Striker', position: 'ST' }),
    ];

    for (const oppAbsenceQuery of [
      'Who is injured for our next opponent?',
      'Who is injured or suspended for our next opponent?',
      'opponent suspensions',
      'opponent injuries',
      'opposition absences',
      'Are any opposition players banned?',
      "Check our next opponent's injuries and bans",
    ]) {
      assert.equal(
        classifyOfflineBriefingIntent(oppAbsenceQuery, null, players),
        'fixture_run_in_and_opponent',
        `Expected "${oppAbsenceQuery}" to route to fixture_run_in_and_opponent`,
      );
    }

    for (const ownSquadQuery of [
      'Should we rotate for the next match?',
      'Who is injured or suspended for the next match?',
      'Who is injured right now?',
      'How do we manage double-gw fatigue and recovery?',
    ]) {
      assert.equal(
        classifyOfflineBriefingIntent(ownSquadQuery, null, players),
        'injuries_and_availability',
        `Expected "${ownSquadQuery}" to stay on injuries_and_availability`,
      );
    }

    const oppAbsenceBriefing = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '14/02/2027',
      nextFixture: 'Jong Cercle (A)',
      leagueStandingSub: '3rd',
      wageSpend: '€18,400 p/w',
      balance: '€245,000',
      players,
      matches: [],
      userQuery: 'Who is injured for our next opponent?',
      hydratedFmSave: {
        fastSync: false,
        decodedPayload: {
          meta: { clubName: 'KVV Zelzate', managerName: 'Bobby Dean', gameDateDmy: '14/02/2027' },
          nextOpponentScout: {
            clubName: 'Jong Cercle',
            last5Results: [],
            absences: [
              {
                playerUid: 501,
                playerName: 'Daan Winger',
                position: 'AMR',
                kind: 'injured',
                detail: 'Hamstring Strain',
                expectedReturn: '2 weeks',
              },
            ],
            outfieldAttributes: null,
            source: 'full_sync',
          },
        },
      } as never,
    });
    assert.equal(
      oppAbsenceBriefing.screenDetected,
      'Local Briefing — Fixture Run-In & Opponent Scouting',
    );
    assert.match(oppAbsenceBriefing.analysisMarkdown, /Opponent Absences \(1\):\*\* Daan Winger/);
  });

  it('R552: resolves non-club-specific FM27 mechanics queries and empty-save playbook follow-up chips while blocking club-specific save queries without a save', () => {
    const emptyBase = {
      clubName: '--',
      saveDate: '--',
      nextFixture: '--',
      leagueStandingSub: '--',
      wageSpend: '--',
      balance: '--',
      players: [] as PlayerRecord[],
      matches: [],
    };

    // Every follow-up chip returned by the empty-save playbook response must resolve to a playbook briefing
    const initialPlaybookRes = buildOfflineTacticalBriefing({
      ...emptyBase,
      userQuery: 'Explain how Dual-Phase IP/OOP tactics work in FM27',
    });
    assert.match(initialPlaybookRes.screenDetected, /^Local Briefing — Playbook \(/);
    assert.ok(initialPlaybookRes.followUpQuestions.includes('Show corner routine roles'));

    for (const chip of initialPlaybookRes.followUpQuestions) {
      const chipRes = buildOfflineTacticalBriefing({
        ...emptyBase,
        userQuery: chip,
      });
      assert.match(
        chipRes.screenDetected,
        /^Local Briefing — Playbook \(/,
        `Follow-up chip "${chip}" must return a Playbook briefing without a loaded save`,
      );
      assert.deepEqual(chipRes.sourceCitations, ['Knowledge Base']);
    }

    const cornerChipRes = buildOfflineTacticalBriefing({
      ...emptyBase,
      userQuery: 'Show corner routine roles',
    });
    assert.equal(cornerChipRes.screenDetected, 'Local Briefing — Playbook (Set Pieces)');

    for (const mechanicsQuery of [
      'How do attacking corners work in FM27?',
      'How does weekly training intensity work in FM27?',
      'How do playing-time promises work in FM27?',
      'How does SCR work in FM27?',
    ]) {
      const res = buildOfflineTacticalBriefing({
        ...emptyBase,
        userQuery: mechanicsQuery,
      });
      assert.match(
        res.screenDetected,
        /^Local Briefing — Playbook \(/,
        `Mechanics query "${mechanicsQuery}" must return a Playbook briefing without a save`,
      );
      assert.deepEqual(res.sourceCitations, ['Knowledge Base']);
    }

    for (const clubSpecificQuery of [
      'Audit my squad contracts',
      'Who should take our corners and set pieces?',
      'What is my SCR compliance right now?',
      'Run a local squad & contract audit after loading my save',
    ]) {
      const res = buildOfflineTacticalBriefing({
        ...emptyBase,
        userQuery: clubSpecificQuery,
      });
      assert.equal(
        res.screenDetected,
        'Offline Briefing — Awaiting .fm Save',
        `Club-specific query "${clubSpecificQuery}" must still return Awaiting .fm Save`,
      );
      assert.deepEqual(res.sourceCitations, ['Hub · Auto-Sync']);
    }
  });

  it('R552: gates Fast Sync Note on hydrated.fastSync and omits comparison rows and Best XI citation for all-null R501 outfieldAttributes', () => {
    const players: PlayerRecord[] = [
      makePlayer({
        id: 'gk-1',
        name: 'Jan Keeper',
        position: 'GK',
        attributes: { reflexes: 14, handling: 13 },
      }),
      makePlayer({
        id: 'cb-1',
        name: 'Bram Defender',
        position: 'D (C)',
        attributes: {
          pace: 14,
          acceleration: 14,
          passing: 12,
          vision: 11,
          tackling: 15,
          marking: 14,
          positioning: 14,
          jumpingReach: 16,
          heading: 15,
          strength: 15,
          stamina: 14,
          naturalFitness: 14,
          decisions: 13,
          composure: 13,
          anticipation: 14,
        },
      }),
    ];

    const baseInput = {
      clubName: 'KVV Zelzate',
      saveDate: '14/02/2027',
      nextFixture: 'Jong Cercle (A)',
      leagueStandingSub: '3rd',
      wageSpend: '€18,400 p/w',
      balance: '€245,000',
      players,
      matches: [],
      userQuery: 'Scout our next opponent',
    };

    // Full Sync (fastSync: false) with nextOpponentScout: null -> neutral Opponent Scout Note, no Fast Sync Note
    const fullSyncNullRes = buildOfflineTacticalBriefing({
      ...baseInput,
      hydratedFmSave: {
        fastSync: false,
        decodedPayload: {
          meta: { clubName: 'KVV Zelzate', managerName: 'Bobby Dean', gameDateDmy: '14/02/2027' },
          nextOpponentScout: null,
        },
      } as never,
    });
    assert.match(fullSyncNullRes.analysisMarkdown, /Opponent Scout Note:/);
    assert.doesNotMatch(fullSyncNullRes.analysisMarkdown, /Fast Sync Note/i);

    // Absent fastSync flag with nextOpponentScout: null -> neutral Opponent Scout Note, no Fast Sync Note
    const absentFastSyncRes = buildOfflineTacticalBriefing({
      ...baseInput,
      hydratedFmSave: {
        decodedPayload: {
          meta: { clubName: 'KVV Zelzate', managerName: 'Bobby Dean', gameDateDmy: '14/02/2027' },
          nextOpponentScout: null,
        },
      } as never,
    });
    assert.match(absentFastSyncRes.analysisMarkdown, /Opponent Scout Note:/);
    assert.doesNotMatch(absentFastSyncRes.analysisMarkdown, /Fast Sync Note/i);

    // Explicit fastSync: true with nextOpponentScout: null -> Fast Sync Note
    const fastSyncRes = buildOfflineTacticalBriefing({
      ...baseInput,
      hydratedFmSave: {
        fastSync: true,
        decodedPayload: {
          meta: { clubName: 'KVV Zelzate', managerName: 'Bobby Dean', gameDateDmy: '14/02/2027' },
          nextOpponentScout: null,
        },
      } as never,
    });
    assert.match(fastSyncRes.analysisMarkdown, /Fast Sync Note:/);
    assert.doesNotMatch(fastSyncRes.analysisMarkdown, /Opponent Scout Note:/);

    // All-null R501 outfieldAttributes -> omits comparison row, emits concise unavailable note, excludes Squad · Best XI
    const allNullAttrsRes = buildOfflineTacticalBriefing({
      ...baseInput,
      hydratedFmSave: {
        fastSync: false,
        decodedPayload: {
          meta: { clubName: 'KVV Zelzate', managerName: 'Bobby Dean', gameDateDmy: '14/02/2027' },
          nextOpponentScout: {
            clubName: 'Jong Cercle',
            last5Results: [],
            absences: [],
            outfieldAttributes: {
              pace: null,
              passing: null,
              defending: null,
              aerial: null,
              physical: null,
              mental: null,
              sampleSize: 0,
            },
            source: 'full_sync',
          },
        },
      } as never,
    });
    assert.match(
      allNullAttrsRes.analysisMarkdown,
      /Outfield Attribute Comparison:\*\* Visible outfield attribute averages for Jong Cercle are unavailable/,
    );
    assert.doesNotMatch(allNullAttrsRes.analysisMarkdown, /Pace:.*--/);
    assert.ok(
      !allNullAttrsRes.sourceCitations.includes('Squad · Best XI'),
      'All-null outfieldAttributes must exclude Squad · Best XI from sourceCitations',
    );
  });

  it('R553: isolates active playbook and shortlist agent quotes via input.storage, handles storage: null/undefined, and survives throwing storage', async () => {
    const { createMemoryStorage } = await import('./browserStorage.ts');
    const realLocalStorage = createMemoryStorage();
    const demoStorage = createMemoryStorage();

    realLocalStorage.setItem(
      PERSONAL_PLAYBOOK_STORAGE_KEY,
      JSON.stringify({
        activePlaybookId: 'real-pb',
        customPlaybooks: [
          {
            id: 'real-pb',
            name: 'Real User Private Playbook',
            summary: 'Real private playbook',
            preferredShape: '3-4-2-1',
            nonNegotiables: ['Real private rule'],
            transferRules: [],
            squadRules: [],
            isBuiltIn: false,
          },
        ],
      }),
    );
    demoStorage.setItem(
      PERSONAL_PLAYBOOK_STORAGE_KEY,
      JSON.stringify({
        activePlaybookId: 'demo-pb',
        customPlaybooks: [
          {
            id: 'demo-pb',
            name: 'Demo Mode Brief Playbook',
            summary: 'Demo playbook',
            preferredShape: '4-2-3-1 DM AM Wide',
            nonNegotiables: ['Demo press rule'],
            transferRules: [],
            squadRules: [],
            isBuiltIn: false,
          },
        ],
      }),
    );

    realLocalStorage.setItem(
      SHORTLIST_AGENT_QUOTES_KEY,
      JSON.stringify({
        '777': {
          targetUid: 777,
          interest: 'not_interested',
          dealType: 'permanent',
          quotedFee: 9_000_000,
          quotedWagePw: 50_000,
          updatedAt: '2027-02-10T00:00:00.000Z',
        },
      }),
    );
    demoStorage.setItem(
      SHORTLIST_AGENT_QUOTES_KEY,
      JSON.stringify({
        '777': {
          targetUid: 777,
          interest: 'interested',
          dealType: 'loan_1yr',
          quotedFee: 0,
          quotedWagePw: 1_500,
          updatedAt: '2027-02-12T00:00:00.000Z',
        },
      }),
    );

    const originalWindow = (globalThis as Record<string, unknown>).window;
    const originalLocalStorage = (globalThis as Record<string, unknown>).localStorage;
    try {
      (globalThis as Record<string, unknown>).window = { localStorage: realLocalStorage };
      (globalThis as Record<string, unknown>).localStorage = realLocalStorage;

      const baseInput = {
        clubName: 'FC Northbridge',
        saveDate: '15 Feb 2027',
        nextFixture: 'vs Rival FC (H)',
        leagueStandingSub: '#2 · 45 pts',
        wageSpend: '£20,000/wk',
        balance: '£2,500,000',
        players: [makePlayer({ id: 'p-1', name: 'Alex Striker', position: 'ST' })],
        matches: [],
        trackedTargets: [
          {
            uid: 777,
            name: 'Luca Demo Target',
            primaryPosition: 'ST',
            age: 21,
            nationality: 'BEL',
            currentClub: 'Gent',
            isFreeAgent: false,
            currentWagePw: 1200,
            transferValue: 500_000,
          },
        ] as never,
        userQuery: 'Review my shortlist targets for striker signings',
      };

      // 1. Demo Mode storage -> includes demo playbook & demo quote, excludes real localStorage
      const demoPlaybookRes = buildOfflineTacticalBriefing({
        ...baseInput,
        userQuery: 'Give me a full tactical briefing',
        storage: demoStorage,
      });
      assert.ok(
        demoPlaybookRes.analysisMarkdown.includes('Demo Mode Brief Playbook'),
        `Expected Demo Mode playbook in offline briefing:\n${demoPlaybookRes.analysisMarkdown}`,
      );
      assert.equal(
        demoPlaybookRes.analysisMarkdown.includes('Real User Private Playbook'),
        false,
        'Real user playbook must not leak into Demo Mode offline briefing',
      );

      const demoShortlistRes = buildOfflineTacticalBriefing({ ...baseInput, storage: demoStorage });
      assert.ok(
        demoShortlistRes.analysisMarkdown.includes('Interested') &&
          demoShortlistRes.analysisMarkdown.includes('£1.50K/wk'),
        `Expected Demo Mode agent quote in offline shortlist briefing:\n${demoShortlistRes.analysisMarkdown}`,
      );
      assert.equal(
        demoShortlistRes.analysisMarkdown.includes('£50K/wk') ||
          demoShortlistRes.analysisMarkdown.includes('£9.0M') ||
          demoShortlistRes.analysisMarkdown.includes('Not Interested'),
        false,
        `Real user agent quote must not leak into Demo Mode offline briefing:\n${demoShortlistRes.analysisMarkdown}`,
      );

      // 2. storage: null -> never reads global localStorage
      const nullPlaybookRes = buildOfflineTacticalBriefing({
        ...baseInput,
        userQuery: 'Give me a full tactical briefing',
        storage: null,
      });
      assert.equal(nullPlaybookRes.analysisMarkdown.includes('Real User Private Playbook'), false);
      assert.equal(nullPlaybookRes.analysisMarkdown.includes('Demo Mode Brief Playbook'), false);
      const nullShortlistRes = buildOfflineTacticalBriefing({ ...baseInput, storage: null });
      assert.equal(nullShortlistRes.analysisMarkdown.includes('£50K/wk'), false);
      assert.equal(nullShortlistRes.analysisMarkdown.includes('£9.0M'), false);

      // 3. storage: undefined -> reads global localStorage
      const defaultPlaybookRes = buildOfflineTacticalBriefing({
        ...baseInput,
        userQuery: 'Give me a full tactical briefing',
      });
      assert.ok(defaultPlaybookRes.analysisMarkdown.includes('Real User Private Playbook'));
      const defaultShortlistRes = buildOfflineTacticalBriefing(baseInput);
      assert.ok(
        defaultShortlistRes.analysisMarkdown.includes('£50K/wk') ||
          defaultShortlistRes.analysisMarkdown.includes('£9.0M') ||
          defaultShortlistRes.analysisMarkdown.includes('Not Interested'),
        `Expected real localStorage agent quote when storage is undefined:\n${defaultShortlistRes.analysisMarkdown}`,
      );

      // 4. Throwing storage -> safely falls back without throwing
      const throwingStorage = {
        getItem() {
          throw new Error('storage blocked');
        },
        setItem() {},
        removeItem() {},
      };
      const safeRes = buildOfflineTacticalBriefing({ ...baseInput, storage: throwingStorage });
      assert.equal(safeRes.analysisMarkdown.includes('Real User Private Playbook'), false);
      assert.ok(safeRes.analysisMarkdown.includes('Luca Demo Target'));
    } finally {
      if (originalWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = originalWindow;
      }
      if (originalLocalStorage === undefined) {
        delete (globalThis as Record<string, unknown>).localStorage;
      } else {
        (globalThis as Record<string, unknown>).localStorage = originalLocalStorage;
      }
    }
  });

  it('R554: flags leaked foreign currency figures in a loaded GBP save and skips currency enforcement when no save is loaded', () => {
    const gbpRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KAA Gent (H)',
      leagueStandingSub: '3rd',
      wageSpend: '£8.66K/wk',
      balance: '-£631K',
      players: [makePlayer({ id: 'p-gbp', name: 'Nathan Kaninda', position: 'AMR', ability: 4.0 })],
      matches: [],
      fallbackReason: 'Cached scouting budget €1.2M',
    });

    assert.ok(
      Array.isArray(gbpRes.accuracyWarnings) &&
        gbpRes.accuracyWarnings.some((w) => w.includes('foreign currency symbol "€"')),
      `Expected foreign currency warning for leaked €1.2M in GBP save, got: ${JSON.stringify(gbpRes.accuracyWarnings)}`,
    );

    const emptySaveRes = buildOfflineTacticalBriefing({
      clubName: '--',
      saveDate: '--',
      nextFixture: '--',
      leagueStandingSub: '--',
      wageSpend: '--',
      balance: '--',
      players: [],
      matches: [],
      fallbackReason: 'Cached scouting budget €1.2M',
    });
    assert.equal(
      emptySaveRes.accuracyWarnings?.some((w) => w.includes('foreign currency symbol')),
      undefined,
    );
  });
});
