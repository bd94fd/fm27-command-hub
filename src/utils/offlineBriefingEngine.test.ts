import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOfflineTacticalBriefing,
  classifyOfflineBriefingIntent,
  resolveOfflineBriefingIntent,
  type OfflineBriefingIntent,
} from './offlineBriefingEngine.ts';
import { ANALYST_CITATION_SECTIONS } from './analystCitations.ts';
import { checkFm27ResponseWarnings } from './fm27AccuracyCheck.ts';
import { MatchLogEntry, PlayerRecord } from '../types/fm27.ts';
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
      loan_watch: 'How are our loaned-out players performing?',
      season_recap: 'Give me our season awards recap',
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

  it('R588: routes staff_review and transfer-budget affordability form_and_finances intents via table-driven queries', () => {
    const cases: ReadonlyArray<{ query: string; expected: OfflineBriefingIntent }> = [
      { query: 'Audit our backroom staff and coaching workload', expected: 'staff_review' },
      { query: 'Do we need more scouts or a new chief scout?', expected: 'staff_review' },
      { query: 'Review our physio and assistant manager contracts', expected: 'staff_review' },
      { query: 'Check sports science and recruitment analyst coverage', expected: 'staff_review' },
      { query: 'Can we afford a new striker this window?', expected: 'form_and_finances' },
      {
        query: 'Do we have the budget to sign a right-back?',
        expected: 'form_and_finances',
      },
      {
        query: 'How much transfer budget for new signings do we have?',
        expected: 'form_and_finances',
      },
      { query: 'Check affordability of new signings', expected: 'form_and_finances' },
    ];

    for (const { query, expected } of cases) {
      assert.equal(
        classifyOfflineBriefingIntent(query),
        expected,
        `Expected intent ${expected} for query=${JSON.stringify(query)}`,
      );
    }
  });

  it('R588: returns explicit screenshot-unavailable responses offline for loaded and empty saves', () => {
    const loadedPlayer = makePlayer({ id: 'p-1', name: 'Jan Keeper', position: 'GK' });
    const cases: ReadonlyArray<{
      name: string;
      players: PlayerRecord[];
      clubName: string;
      userQuery: string;
      attachedImageCount: number;
      fallbackReason?: string;
      expectedHeading: RegExp;
      expectedBody: RegExp;
      expectedCitation: string;
    }> = [
      {
        name: 'loaded save with single screenshot and screenshot-focused query',
        players: [loadedPlayer],
        clubName: 'KVV Zelzate',
        userQuery: 'What does this screenshot show?',
        attachedImageCount: 1,
        fallbackReason: 'GEMINI_API_KEY missing',
        expectedHeading: /### KVV Zelzate — Screenshot Inspection Unavailable Offline/,
        expectedBody:
          /Your attached screenshot cannot be inspected.*ask a text question about KVV Zelzate's squad/s,
        expectedCitation: 'Hub · Live Club Snapshot',
      },
      {
        name: 'loaded save with multiple screenshots and empty query',
        players: [loadedPlayer],
        clubName: 'KVV Zelzate',
        userQuery: '',
        attachedImageCount: 2,
        expectedHeading: /### KVV Zelzate — Screenshot Inspection Unavailable Offline/,
        expectedBody: /Your 2 attached screenshots cannot be inspected/,
        expectedCitation: 'Hub · Live Club Snapshot',
      },
      {
        name: 'empty save with attached screenshot',
        players: [],
        clubName: '--',
        userQuery: 'Analyse this tactics screen',
        attachedImageCount: 1,
        expectedHeading: /### Screenshot Inspection Unavailable Offline/,
        expectedBody: /import your `\.fm` save and ask a text question for local club analysis/,
        expectedCitation: 'Hub · Auto-Sync',
      },
    ];

    for (const tc of cases) {
      const res = buildOfflineTacticalBriefing({
        clubName: tc.clubName,
        saveDate: '15/09/2027',
        nextFixture: '--',
        leagueStandingSub: '--',
        wageSpend: '--',
        balance: '--',
        players: tc.players,
        matches: [],
        userQuery: tc.userQuery,
        attachedImageCount: tc.attachedImageCount,
        fallbackReason: tc.fallbackReason,
      });

      assert.equal(
        res.screenDetected,
        'Offline Briefing — Screenshot Unavailable Offline',
        tc.name,
      );
      assert.equal(res.chronicleOutcomeMetric, 'Screenshot Skipped Offline', tc.name);
      assert.match(res.analysisMarkdown, tc.expectedHeading, tc.name);
      assert.match(res.analysisMarkdown, tc.expectedBody, tc.name);
      assert.ok(res.sourceCitations.includes(tc.expectedCitation as never), tc.name);
    }
  });

  it('R588: handles empty-save playbook lookup, dual-phase fallback, personal playbook summary, and awaiting-save fallback', () => {
    const storeMap = new Map<string, string>();
    storeMap.set(
      PERSONAL_PLAYBOOK_STORAGE_KEY,
      JSON.stringify({
        activePlaybookId: 'pb-custom',
        customPlaybooks: [
          {
            id: 'pb-custom',
            name: 'High Press 4-3-3',
            summary: 'Custom high press playbook',
            preferredShape: '4-3-3 DM Wide',
            nonNegotiables: ['Compact rest defence', '62m flank subs'],
            transferRules: [],
            squadRules: [],
            isBuiltIn: false,
          },
        ],
      }),
    );
    const mockStorage = {
      getItem: (k: string) => storeMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        storeMap.set(k, v);
      },
      removeItem: (k: string) => {
        storeMap.delete(k);
      },
    };

    const emptyBase = {
      clubName: '--',
      saveDate: '--',
      nextFixture: '--',
      leagueStandingSub: '--',
      wageSpend: '--',
      balance: '--',
      players: [] as PlayerRecord[],
      matches: [],
      storage: mockStorage,
    };

    // 1. Direct playbook_guide query with personal playbook summary
    const directRes = buildOfflineTacticalBriefing({
      ...emptyBase,
      userQuery: 'Explain how Dual-Phase IP/OOP tactics work in FM27',
      fallbackReason: 'Offline mode active',
    });
    assert.equal(directRes.chronicleOutcomeMetric, 'Local Playbook');
    assert.match(directRes.analysisMarkdown, /Active Playbook \(High Press 4-3-3\)/);
    assert.match(directRes.analysisMarkdown, /Compact rest defence/);
    assert.match(directRes.analysisMarkdown, /Import your `\.fm` save file anytime/);

    // 2. Set-pieces mechanics query on empty save
    const setPieceRes = buildOfflineTacticalBriefing({
      ...emptyBase,
      userQuery: 'How do corners and set pieces work in FM27?',
    });
    assert.equal(setPieceRes.chronicleOutcomeMetric, 'Local Playbook');
    assert.ok(setPieceRes.sourceCitations.includes('Knowledge Base'));

    // 3. Playbook query with zero direct KB hits falls back to "dual phase tactics"
    const fallbackKbRes = buildOfflineTacticalBriefing({
      ...emptyBase,
      userQuery: 'playbook zzzqxjklmn',
    });
    assert.equal(fallbackKbRes.chronicleOutcomeMetric, 'Local Playbook');
    assert.match(fallbackKbRes.analysisMarkdown, /Import your `\.fm` save file anytime/);

    // 4. Club-specific query on empty save returns awaiting-save notice
    const clubSpecificRes = buildOfflineTacticalBriefing({
      ...emptyBase,
      userQuery: 'Who is my best striker and how are our finances?',
    });
    assert.equal(clubSpecificRes.screenDetected, 'Offline Briefing — Awaiting .fm Save');
    assert.match(clubSpecificRes.analysisMarkdown, /No `\.fm` save or squad export is loaded yet/);
  });

  it('R588: applies manual customSlots overrides in getXi and exercises both getTrainingLine branches', () => {
    const strongAttrs = {
      pace: 15,
      acceleration: 15,
      stamina: 15,
      jumpingReach: 15,
      determination: 15,
      passing: 15,
      finishing: 15,
      tackling: 15,
      firstTouch: 15,
      decisions: 15,
      workRate: 15,
      offTheBall: 15,
      reflexes: 16,
      handling: 16,
      oneOnOnes: 16,
      aerialReach: 16,
      commandOfArea: 16,
      kicking: 15,
      throwing: 15,
      agility: 15,
      positioning: 16,
      concentration: 16,
      anticipation: 16,
    };
    const fullSquad: PlayerRecord[] = [
      makePlayer({
        id: 'p-gk',
        name: 'A. Keeper',
        position: 'GK',
        positionRatings: { GK: 20 },
        attributes: strongAttrs,
      }),
      makePlayer({
        id: 'p-dr',
        name: 'B. RightBack',
        position: 'DR',
        positionRatings: { DR: 20 },
        attributes: strongAttrs,
      }),
      makePlayer({
        id: 'p-dc1',
        name: 'C. Stopper',
        position: 'DC',
        positionRatings: { DC: 20 },
        attributes: strongAttrs,
      }),
      makePlayer({
        id: 'p-dc2',
        name: 'D. BallPlay',
        position: 'DC',
        positionRatings: { DC: 20 },
        attributes: strongAttrs,
      }),
      makePlayer({
        id: 'p-dl',
        name: 'E. LeftBack',
        position: 'DL',
        positionRatings: { DL: 20 },
        attributes: strongAttrs,
      }),
      makePlayer({
        id: 'p-dm',
        name: 'F. Anchor',
        position: 'DM',
        positionRatings: { DM: 20 },
        attributes: strongAttrs,
      }),
      makePlayer({
        id: 'p-mc1',
        name: 'G. BoxMid',
        position: 'MC',
        positionRatings: { MC: 20 },
        attributes: strongAttrs,
      }),
      makePlayer({
        id: 'p-mc2',
        name: 'H. PlayMid',
        position: 'MC',
        positionRatings: { MC: 20 },
        attributes: strongAttrs,
      }),
      makePlayer({
        id: 'p-amr',
        name: 'I. RightWing',
        position: 'AMR',
        positionRatings: { AMR: 20 },
        attributes: strongAttrs,
      }),
      makePlayer({
        id: 'p-aml',
        name: 'J. LeftWing',
        position: 'AML',
        positionRatings: { AML: 20 },
        attributes: strongAttrs,
      }),
      makePlayer({
        id: 'p-st1',
        name: 'K. MainStriker',
        position: 'ST',
        positionRatings: { ST: 20 },
        attributes: strongAttrs,
      }),
      makePlayer({
        id: 'p-st2',
        name: 'L. ManualStriker',
        position: 'ST',
        positionRatings: { ST: 19 },
        attributes: strongAttrs,
      }),
    ];

    // Strong 12-man first-team pool (weakSlots.length === 0) + manual customSlots overrides
    const strongRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KAA Gent (H)',
      leagueStandingSub: '1st',
      wageSpend: '£10K/wk',
      balance: '£300K',
      players: fullSquad,
      matches: [],
      userQuery: 'Show my best XI and tactics',
      customSlots: [
        {
          slotId: 'ST',
          playerId: 'p-st2',
          ipRole: 'Poacher',
          oopRole: 'Pressing Forward',
        },
        {
          slotId: 'GK',
          playerId: 'p-gk',
          ipRole: '',
          oopRole: '',
        },
        {
          slotId: 'DM',
          playerId: 'non-existent-player-id',
          ipRole: 'Anchor',
          oopRole: 'Holding DM',
        },
      ],
    });

    assert.match(strongRes.analysisMarkdown, /L\. ManualStriker \(Poacher \/ Pressing Forward\)/);
    assert.match(strongRes.analysisMarkdown, /Recovery & Cohesion Focus:/);
    assert.ok(
      strongRes.immediateClicks.some((c) => c.includes('Confirm Starting XI Role Pairings')),
    );

    // Sparse squad (weakSlots.length > 0) triggers Tactical Effectiveness Focus branch
    const weakRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KAA Gent (H)',
      leagueStandingSub: '12th',
      wageSpend: '£6K/wk',
      balance: '£50K',
      players: [fullSquad[0], fullSquad[10]],
      matches: [],
      userQuery: 'Show my best XI and tactics',
    });

    assert.match(weakRes.analysisMarkdown, /Tactical Effectiveness Focus:/);
  });

  it('R588: covers shortlist recruitment hints, empty shortlist weak slots, free-agent/budget-blocked/unknown-club targets, and active recruitment cases', () => {
    const squad = [
      makePlayer({ id: 'p-gk', name: 'Jan Keeper', position: 'GK', positionRatings: { GK: 20 } }),
      makePlayer({ id: 'p-st', name: 'Lars Striker', position: 'ST', positionRatings: { ST: 18 } }),
    ];

    // 1. Empty shortlist -> shows Priority Tactical Gaps and Recruitment Focuses click
    const emptyShortlistRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KAA Gent (H)',
      leagueStandingSub: '6th',
      wageSpend: '£8K/wk',
      balance: '£120K',
      players: squad,
      matches: [],
      userQuery: 'Review our shortlist targets',
      trackedTargets: [],
    });
    assert.match(emptyShortlistRes.analysisMarkdown, /No shortlisted targets are loaded/);
    assert.match(emptyShortlistRes.analysisMarkdown, /Priority Tactical Gaps:/);
    assert.ok(emptyShortlistRes.immediateClicks.some((c) => c.includes('Recruitment Focuses')));

    // 2. Populated shortlist with free agent, unknown club + unlisted wage, budget-blocked target, attribute sort, and recruitment cases
    const populatedRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KAA Gent (H)',
      leagueStandingSub: '6th',
      wageSpend: '£8K/wk',
      balance: '£120K',
      players: squad,
      matches: [],
      userQuery: 'Review shortlist striker targets with high pace',
      hydratedFmSave: {
        decodedPayload: {
          finances: {
            balance: 120000,
            transferBudgetRemaining: 25000,
            wagePayrollWeekly: 8000,
            wageBudgetWeekly: 10000,
          },
        },
      } as never,
      trackedTargets: [
        {
          uid: 101,
          name: 'Free Agent Striker',
          age: 22,
          nationality: 'BEL',
          primaryPosition: 'ST',
          positions: ['ST'],
          positionRatings: { ST: 18 },
          currentClub: '',
          isFreeAgent: true,
          transferValue: 0,
          currentWagePw: 600,
          ability: 3.5,
          potential: 4.0,
          attributes: {
            pace: 17,
            acceleration: 16,
            stamina: 14,
            jumpingReach: 13,
            determination: 15,
            passing: 12,
            finishing: 14,
            tackling: 7,
            firstTouch: 13,
            decisions: 13,
            workRate: 14,
            offTheBall: 15,
          },
        } as never,
        {
          uid: 102,
          name: 'Expensive Unknown Club ST',
          age: 25,
          nationality: 'NED',
          primaryPosition: 'ST',
          positions: ['ST'],
          positionRatings: { ST: 19 },
          currentClub: '',
          isFreeAgent: false,
          transferValue: 2500000,
          currentWagePw: 0,
          ability: 4.0,
          potential: 4.0,
          attributes: {
            pace: 14,
            acceleration: 14,
            stamina: 14,
            jumpingReach: 14,
            determination: 14,
            passing: 12,
            finishing: 16,
            tackling: 6,
            firstTouch: 14,
            decisions: 14,
            workRate: 13,
            offTheBall: 15,
          },
        } as never,
      ],
      recruitmentCases: [
        {
          id: 'rc-1',
          playerName: 'Free Agent Striker',
          position: 'ST',
          stage: 'Scouted',
          interest: 'Very Interested',
          targetIpRole: 'Channel Forward',
          targetOopRole: 'Centre Forward',
          estimatedFee: 'Free',
        } as never,
        {
          id: 'rc-2',
          playerName: 'Backup Winger',
          position: 'AMR',
          stage: 'Shortlisted',
          interest: 'Interested',
          targetIpRole: 'Winger',
          targetOopRole: 'Tracking Winger',
        } as never,
      ],
    });

    assert.match(populatedRes.analysisMarkdown, /Filtered for \*\*ST\*\*/);
    assert.match(populatedRes.analysisMarkdown, /Sorted by Requested Attribute:\*\* Pace/);
    assert.match(populatedRes.analysisMarkdown, /Free Agent Striker.*Free Agent/);
    assert.match(populatedRes.analysisMarkdown, /\*\*Pace: 17\/20\*\*/);
    assert.match(populatedRes.analysisMarkdown, /Expensive Unknown Club ST.*Unknown Club/);
    assert.match(populatedRes.analysisMarkdown, /current club wage unlisted/);
    assert.match(populatedRes.analysisMarkdown, /Budget-Blocked Caveat:/);
    assert.match(populatedRes.analysisMarkdown, /Active Recruitment Cases \(2\):/);
    assert.match(populatedRes.analysisMarkdown, /Est\. Free/);
    assert.ok(
      populatedRes.immediateClicks.some((c) => c.includes('Offer 2-Week Trial (Free Agents)')),
    );

    // 3. Bucket miss fallback ("goalkeeper" when only ST targets exist)
    const bucketMissRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KAA Gent (H)',
      leagueStandingSub: '6th',
      wageSpend: '£8K/wk',
      balance: '£120K',
      players: squad,
      matches: [],
      userQuery: 'Review shortlist goalkeeper targets',
      trackedTargets: [
        {
          uid: 103,
          name: 'Only Striker',
          age: 23,
          nationality: 'BEL',
          primaryPosition: 'ST',
          positions: ['ST'],
          positionRatings: { ST: 18 },
          currentClub: 'Deinze',
          isFreeAgent: false,
          transferValue: 5000000,
          currentWagePw: 1200,
          ability: 3.5,
          potential: 4.0,
          attributes: { pace: 15, acceleration: 14, finishing: 14 },
        } as never,
      ],
      hydratedFmSave: {
        decodedPayload: {
          finances: {
            balance: 10000,
            transferBudgetRemaining: 0,
            wagePayrollWeekly: 8000,
            wageBudgetWeekly: 8000,
          },
        },
      } as never,
    });

    assert.match(
      bucketMissRes.analysisMarkdown,
      /No exact \*\*GK\*\* matches on shortlist \(showing top overall targets\)/,
    );
    assert.ok(bucketMissRes.immediateClicks.some((c) => c.includes('Recruitment Focuses')));
  });

  it('R588: returns clear empty-staff output when staff_review is requested with no staff loaded', () => {
    const res = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KAA Gent (H)',
      leagueStandingSub: '3rd',
      wageSpend: '£8.5K/wk',
      balance: '£150K',
      players: [makePlayer({ id: 'p-1', name: 'Jan Keeper', position: 'GK' })],
      matches: [],
      staff: [],
      userQuery: 'Audit our backroom staff and coaching ratings',
    });

    assert.equal(res.screenDetected, 'Local Briefing — Backroom Staff Review');
    assert.equal(res.chronicleOutcomeMetric, 'No Staff Loaded');
    assert.match(res.analysisMarkdown, /### KVV Zelzate — Backroom Staff & Coaching Review/);
    assert.match(res.analysisMarkdown, /No backroom staff records are loaded/);
    assert.ok(res.sourceCitations.includes('Staff · Directory'));
    assert.ok(res.immediateClicks.some((c) => c.includes('Job Centre')));
  });

  it('R588: covers player_evaluation multi-player comparison, leadership badges, secondaryPositions, and contract/transfer clicks', () => {
    const players: PlayerRecord[] = [
      makePlayer({
        id: 'p-cap',
        name: 'Bram Captain',
        position: 'DC',
        secondaryPositions: ['DM', 'DR'],
        positionRatings: undefined,
        isCaptain: true,
        wagePw: 0,
        expires: '',
        contractExpiryMonths: 3,
        goals: 0,
        xG: 1.2,
        rating: 7.4,
      }),
      makePlayer({
        id: 'p-vice',
        name: 'Sven Vice',
        position: 'ST',
        isViceCaptain: true,
        age: 34,
        ability: 1.5,
        potential: 1.5,
        wagePw: 9000,
        contractExpiryMonths: undefined,
        expires: '2029-06-30',
        goals: 1,
        xG: 0.5,
        positionRatings: { ST: 18, AMR: 14, AML: 12, MC: 8 },
      }),
    ];

    const multiRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KAA Gent (H)',
      leagueStandingSub: '3rd',
      wageSpend: '£12K/wk',
      balance: '£200K',
      players,
      matches: [],
      userQuery: 'Compare Bram Captain vs Sven Vice',
    });

    assert.match(
      multiRes.analysisMarkdown,
      /Squad Player Evaluation \(Bram Captain vs Sven Vice\)/,
    );
    assert.match(multiRes.analysisMarkdown, /Club Captain/);
    assert.match(multiRes.analysisMarkdown, /Vice-Captain/);
    assert.match(multiRes.analysisMarkdown, /secondary: DM, DR/);
    assert.match(multiRes.analysisMarkdown, /Wage Unlisted/);
    assert.ok(
      multiRes.immediateClicks.some((c) => c.includes('Offer New Contract (Bram Captain)')),
    );

    const sellRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KAA Gent (H)',
      leagueStandingSub: '3rd',
      wageSpend: '£12K/wk',
      balance: '£200K',
      players,
      matches: [],
      userQuery: 'Evaluate Sven Vice',
    });
    assert.match(sellRes.analysisMarkdown, /Player Evaluation: Sven Vice/);
    assert.ok(
      sellRes.immediateClicks.some(
        (c) => c.includes('TransferRoom') || c.includes('Individual Training Focus'),
      ),
    );
  });

  it('R588: covers fixture_run_in_and_opponent scout edge cases (empty form/absences, unavailable/partial attributes, truncated, fastSync, no fixtures)', () => {
    const squad = [
      makePlayer({ id: 'p-st', name: 'Lars Striker', position: 'ST', positionRatings: { ST: 19 } }),
    ];

    // 1. Scout report with empty form, empty absences, all-null outfieldAttributes, and truncated flag
    const emptyScoutRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'RFC Liege (A)',
      leagueStandingSub: '4th',
      wageSpend: '£8K/wk',
      balance: '£150K',
      players: squad,
      matches: [],
      userQuery: 'Scout our next opponent and fixture run-in',
      hydratedFmSave: {
        decodedPayload: {
          upcomingFixtures: [],
          leagueStanding: {
            nextOpponentStanding: {
              clubName: 'RFC Liege',
              position: 10,
              points: 18,
              played: 14,
              goalDiff: -3,
            },
          },
          nextOpponentScout: {
            clubName: 'RFC Liege',
            last5Results: [],
            absences: [],
            outfieldAttributes: {
              pace: null,
              passing: 0,
              defending: null,
              aerial: null,
              physical: null,
              mental: null,
            },
            truncated: true,
          },
        },
      } as never,
    });
    assert.match(emptyScoutRes.analysisMarkdown, /No recent match results decoded/);
    assert.match(emptyScoutRes.analysisMarkdown, /None reported in decoded scout report/);
    assert.match(
      emptyScoutRes.analysisMarkdown,
      /Visible outfield attribute averages for RFC Liege are unavailable/,
    );
    assert.match(emptyScoutRes.analysisMarkdown, /partially truncated/);
    assert.match(emptyScoutRes.analysisMarkdown, /No upcoming fixture schedule is decoded/);

    // 2. Partial outfield attributes (some opp-only, some xi-only, some both)
    const partialAttrRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'RFC Liege (A)',
      leagueStandingSub: '4th',
      wageSpend: '£8K/wk',
      balance: '£150K',
      players: squad,
      matches: [],
      userQuery: 'Scout our next opponent',
      hydratedFmSave: {
        decodedPayload: {
          nextOpponentScout: {
            clubName: 'RFC Liege',
            last5Results: [{ result: 'L', score: '0-2', opponent: 'Genk', venue: 'A' }],
            absences: [
              {
                playerName: 'Marc Injured',
                position: 'DC',
                kind: 'Injured',
                detail: 'Hamstring',
                expectedReturn: '2 weeks',
              },
            ],
            outfieldAttributes: {
              pace: 13.5,
              passing: null,
              defending: 12.0,
              aerial: null,
              physical: null,
              mental: null,
            },
          },
        },
      } as never,
    });
    assert.match(
      partialAttrRes.analysisMarkdown,
      /Marc Injured \(DC, Injured: Hamstring, return 2 weeks\)/,
    );
    assert.match(partialAttrRes.analysisMarkdown, /Outfield Attribute Comparison/);

    // 3. Fast Sync without opponent scout
    const fastSyncRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'RFC Liege (A)',
      leagueStandingSub: '4th',
      wageSpend: '£8K/wk',
      balance: '£150K',
      players: squad,
      matches: [],
      userQuery: 'Scout our next opponent',
      hydratedFmSave: { fastSync: true, decodedPayload: {} } as never,
    });
    assert.match(fastSyncRes.analysisMarkdown, /Fast Sync Note:/);

    // 4. Full Sync without opponent scout
    const noScoutRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'RFC Liege (A)',
      leagueStandingSub: '4th',
      wageSpend: '£8K/wk',
      balance: '£150K',
      players: squad,
      matches: [],
      userQuery: 'Scout our next opponent',
    });
    assert.match(noScoutRes.analysisMarkdown, /Opponent Scout Note:/);
  });

  it('R588: covers morale_and_promises, training_focus, set_pieces empty attributes, customTacticPresets, and clean contracts_and_transfers fallback', () => {
    const players: PlayerRecord[] = [
      makePlayer({
        id: 'p-1',
        name: 'Alex Leader',
        position: 'GK',
        isCaptain: true,
        rawMorale: 16,
        sharpness: 58,
        contractExpiryMonths: 24,
        attributes: {
          pace: 0,
          acceleration: 0,
          stamina: 0,
          jumpingReach: 0,
          determination: 0,
          passing: 0,
          finishing: 0,
          tackling: 0,
          firstTouch: 0,
          decisions: 0,
          workRate: 0,
          offTheBall: 0,
        },
      }),
      makePlayer({
        id: 'p-2',
        name: 'Ben LowMorale',
        position: 'ST',
        isViceCaptain: true,
        morale: 'Poor',
        contractExpiryMonths: 24,
        attributes: {
          pace: 0,
          acceleration: 0,
          stamina: 0,
          jumpingReach: 0,
          determination: 0,
          passing: 0,
          finishing: 0,
          tackling: 0,
          firstTouch: 0,
          decisions: 0,
          workRate: 0,
          offTheBall: 0,
        },
      }),
      makePlayer({
        id: 'p-3',
        name: 'Carl Happy',
        position: 'MC',
        morale: 'Superb',
        contractExpiryMonths: 24,
        attributes: {
          pace: 0,
          acceleration: 0,
          stamina: 0,
          jumpingReach: 0,
          determination: 0,
          passing: 0,
          finishing: 0,
          tackling: 0,
          firstTouch: 0,
          decisions: 0,
          workRate: 0,
          offTheBall: 0,
        },
      }),
    ];

    // 1. Morale & promises with string/numeric morale, captains, and empty promises
    const moraleRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KAA Gent (H)',
      leagueStandingSub: '3rd',
      wageSpend: '£8K/wk',
      balance: '£200K',
      players,
      matches: [],
      userQuery: 'Check squad morale and playing-time promises',
    });
    assert.match(
      moraleRes.analysisMarkdown,
      /Decoded Squad Morale \(3 players\):.*2 High\/Superb · 1 Low\/Watchlist/,
    );
    assert.match(moraleRes.analysisMarkdown, /Low Morale Watch:.*Ben LowMorale/);
    assert.match(
      moraleRes.analysisMarkdown,
      /Dressing-Room Leadership:.*Alex Leader \(Captain\), Ben LowMorale \(Vice-Captain\)/,
    );
    assert.match(moraleRes.analysisMarkdown, /No active playing-time promise risks/);

    // 2. Morale with no morale values exposed + active promise risks
    const noMoraleRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KAA Gent (H)',
      leagueStandingSub: '3rd',
      wageSpend: '£8K/wk',
      balance: '£200K',
      players: [makePlayer({ id: 'p-nm', name: 'Quiet Player', position: 'MC' })],
      matches: [],
      userQuery: 'Check squad morale and playing-time promises',
      liveGovernance: {
        playerPromiseAudits: [
          {
            playerName: 'Quiet Player',
            promisedPlayingTime: 'Important Player',
            actualMinutesSharePct: 30,
            minutesPlayed: 270,
            status: 'at_risk',
          },
          {
            playerName: 'Steady Player',
            promisedPlayingTime: 'Squad Player',
            actualMinutesSharePct: 75,
            minutesPlayed: 675,
            status: 'on_track',
          },
        ],
      } as never,
    });
    assert.match(noMoraleRes.analysisMarkdown, /Morale values are not exposed/);
    assert.match(noMoraleRes.analysisMarkdown, /1 At Risk\/Breached · 1 On Track/);
    assert.equal(noMoraleRes.chronicleOutcomeMetric, '1 Promise Risks');

    // 3. Training focus with low sharpness, live tactic, and no congestion
    const trainRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KAA Gent (H)',
      leagueStandingSub: '3rd',
      wageSpend: '£8K/wk',
      balance: '£200K',
      players,
      matches: [],
      userQuery: 'What should our weekly training focus be?',
      liveLastMatchTactic: {
        tacticName: '4-3-3 Press',
        inPossessionFormation: '4-3-3 DM Wide',
        outOfPossessionFormation: '4-5-1',
        mentality: 'Positive',
        styleName: 'Gegenpress',
        tacticalEffectivenessScore: 84,
      } as never,
    });
    assert.match(
      trainRes.analysisMarkdown,
      /Match Sharpness Watch \(< 70%\):.*Alex Leader \(58%\)/,
    );
    assert.match(trainRes.analysisMarkdown, /Active Save Tactic \(4-3-3 Press\)/);
    assert.equal(trainRes.chronicleOutcomeMetric, 'Tactical Effectiveness');

    // 4. Set pieces with no outfielders (aerialThreats.length === 0) and with 0-attribute outfielders (JR -- / Cor --)
    const spZeroAttrRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KAA Gent (H)',
      leagueStandingSub: '3rd',
      wageSpend: '£8K/wk',
      balance: '£200K',
      players,
      matches: [],
      userQuery: 'Who should take our corners and set pieces?',
    });
    assert.match(spZeroAttrRes.analysisMarkdown, /JR --/);
    assert.match(spZeroAttrRes.analysisMarkdown, /Cor --/);

    const spGkOnlyRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KAA Gent (H)',
      leagueStandingSub: '3rd',
      wageSpend: '£8K/wk',
      balance: '£200K',
      players: [players[0]],
      matches: [],
      userQuery: 'Who should take our corners and set pieces?',
    });
    assert.match(
      spGkOnlyRes.analysisMarkdown,
      /No detailed Jumping Reach or Corner attributes detected yet/,
    );

    // 5. Custom tactic preset (applyToAnalystOnly + empty instructions -> Default)
    const presetRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KAA Gent (H)',
      leagueStandingSub: '3rd',
      wageSpend: '£8K/wk',
      balance: '£200K',
      players,
      matches: [],
      userQuery: 'Show my best XI and tactics',
      applyToAnalystOnly: true,
      customTacticPresets: [
        {
          id: 'preset-1',
          name: 'Away Counter',
          shape: '4-3-3 DM Wide',
          mentality: '',
          teamInstructions: { inPossession: [], inTransition: [], outOfPossession: [] },
        } as never,
      ],
    });
    assert.match(
      presetRes.analysisMarkdown,
      /Active Pitch XI Preset \(Away Counter · Sandbox Draft\):.*Mentality Balanced · Instructions: Default/,
    );

    // 6. Clean contracts_and_transfers with zero expiring and zero sell candidates -> fallback click
    const cleanContractsRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KAA Gent (H)',
      leagueStandingSub: '3rd',
      wageSpend: '£8K/wk',
      balance: '£200K',
      players: [
        makePlayer({
          id: 'p-clean',
          name: 'Core Mid',
          position: 'MC',
          age: 22,
          ability: 4.0,
          potential: 4.5,
          contractExpiryMonths: 36,
          wagePw: 800,
        }),
      ],
      matches: [],
      userQuery: 'Review expiring contracts and transfer audit',
    });
    assert.ok(
      cleanContractsRes.immediateClicks.some((c) =>
        c.includes('Review Contract Horizons & Outgoing Loan Options'),
      ),
    );
  });

  it('R588: covers follow-up history intent resolution, inline screenshot warning banner, decoded injuries/suspensions, and populated staff_review', () => {
    const players: PlayerRecord[] = [
      makePlayer({
        id: 'p-1',
        uid: 501,
        name: 'Joris Midfielder',
        position: 'MC',
        positionRatings: { MC: 19 },
      }),
      makePlayer({
        id: 'p-2',
        uid: 502,
        name: 'Timo Winger',
        position: 'AMR',
        positionRatings: { AMR: 18 },
      }),
    ];

    // 1. Follow-up turn resolving from assistant screenDetected (player_evaluation), assistant heading, and unmatched fallback
    const fromPlayerScreen = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KAA Gent (H)',
      leagueStandingSub: '3rd',
      wageSpend: '£8K/wk',
      balance: '£200K',
      players,
      matches: [],
      userQuery: 'Tell me more',
      priorTurnsForHistory: [
        {
          id: 't-1',
          role: 'assistant',
          timestampIso: '2027-09-15T10:00:00.000Z',
          screenDetected: 'Local Briefing — Player Evaluation (Joris Midfielder)',
          chronicleTitle: 'KVV Zelzate Player Evaluation — Joris Midfielder',
        } as never,
      ],
    });
    assert.match(fromPlayerScreen.analysisMarkdown, /Player Evaluation: Joris Midfielder/);

    const fromHeading = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KAA Gent (H)',
      leagueStandingSub: '3rd',
      wageSpend: '£8K/wk',
      balance: '£200K',
      players,
      matches: [],
      userQuery: 'What else?',
      priorTurnsForHistory: [
        {
          id: 't-2',
          role: 'assistant',
          timestampIso: '2027-09-15T10:01:00.000Z',
          screenDetected: '',
          analysisMarkdown: '### KVV Zelzate — Set-Piece Specialists & Routines\nDetails...',
        } as never,
      ],
    });
    assert.equal(fromHeading.screenDetected, 'Local Briefing — Set Pieces');

    const unmatchedHistory = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KAA Gent (H)',
      leagueStandingSub: '3rd',
      wageSpend: '£8K/wk',
      balance: '£200K',
      players,
      matches: [],
      userQuery: 'Anything else?',
      priorTurnsForHistory: [
        {
          id: 't-3',
          role: 'user',
          timestampIso: '2027-09-15T10:02:00.000Z',
          userText: 'hello there',
        } as never,
        {
          id: 't-4',
          role: 'assistant',
          timestampIso: '2027-09-15T10:02:05.000Z',
          screenDetected: '',
          analysisMarkdown: 'General greeting',
        } as never,
      ],
    });
    assert.equal(unmatchedHistory.screenDetected, 'Offline DoF & Tactical Briefing');

    // 2. Domain query with attachedImageCount > 0 shows inline screenshot notice banner + decoded injuries & next-match ban
    const availRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KAA Gent (H)',
      leagueStandingSub: '3rd',
      wageSpend: '£8K/wk',
      balance: '£200K',
      players,
      matches: [],
      attachedImageCount: 1,
      userQuery: 'Who is injured or suspended for the next match?',
      hydratedFmSave: {
        activeSuspensions: [
          {
            playerUid: 501,
            playerName: 'Joris Midfielder',
            competitionName: 'Eerste Nationale VV',
            scope: 'league',
            reason: '5 Yellow Cards',
            matchesRemaining: 1,
          },
        ],
        decodedPayload: {
          upcomingFixtures: [
            {
              dateDmy: '18/09/2027',
              competition: 'Eerste Nationale VV',
              opponent: 'KAA Gent',
              venue: 'H',
            },
          ],
          activeInjuries: [
            { playerName: 'Timo Winger', typeName: 'Ankle Sprain' },
            { playerName: '', typeName: 'Groin Strain' },
          ],
        },
      } as never,
    });
    assert.match(availRes.analysisMarkdown, /Offline Screenshot Notice:/);
    assert.match(
      availRes.analysisMarkdown,
      /Timo Winger \(Ankle Sprain\), Player \(Groin Strain\)/,
    );
    assert.match(availRes.analysisMarkdown, /Suspended for Next Match \(1\):\*\* Joris Midfielder/);

    // 3. Populated staff_review via hydratedFmSave.updatedStaff + loaded-save playbook_guide with lastTactic
    const staffRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KAA Gent (H)',
      leagueStandingSub: '3rd',
      wageSpend: '£8K/wk',
      balance: '£200K',
      players,
      matches: [],
      userQuery: 'Audit our backroom staff',
      hydratedFmSave: {
        updatedStaff: [
          {
            id: 'st-1',
            name: 'Coach Overworked',
            role: 'Coach',
            age: 42,
            nation: 'BEL',
            wagePw: 2500,
            expires: '30/11/2027',
            notes: '',
            attributes: {
              attacking: 15,
              defending: 15,
              fitness: 15,
              goalkeeping: 5,
              tactical: 15,
              technical: 15,
              mental: 15,
              workingWithYoungsters: 14,
              determination: 16,
              levelOfDiscipline: 16,
              motivating: 16,
            },
          },
          {
            id: 'st-2',
            name: 'Weak Coach',
            role: 'Coach',
            age: 55,
            nation: 'BEL',
            wagePw: 4000,
            expires: '30/11/2027',
            notes: '',
            attributes: {
              attacking: 4,
              defending: 4,
              fitness: 4,
              goalkeeping: 4,
              tactical: 4,
              technical: 4,
              mental: 4,
              workingWithYoungsters: 4,
              determination: 4,
              levelOfDiscipline: 4,
              motivating: 4,
            },
          },
        ],
      } as never,
    });
    assert.match(staffRes.analysisMarkdown, /Headline Verdict \(2 staff\):/);
    assert.ok(staffRes.immediateClicks.length > 0);

    // 4. Loaded-save playbook_guide with liveLastMatchTactic and zero direct KB hits fallback
    const loadedPlaybookRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KAA Gent (H)',
      leagueStandingSub: '3rd',
      wageSpend: '£8K/wk',
      balance: '£200K',
      players,
      matches: [],
      userQuery: 'playbook zzzqxjklmn',
      liveLastMatchTactic: {
        tacticName: '4-3-3 Press',
        inPossessionFormation: '4-3-3 DM Wide',
        outOfPossessionFormation: '4-5-1',
        mentality: 'Positive',
        styleName: 'Gegenpress',
        tacticalEffectivenessScore: 81,
      } as never,
    });
    assert.match(loadedPlaybookRes.analysisMarkdown, /Applied to KVV Zelzate:/);
    assert.match(loadedPlaybookRes.analysisMarkdown, /active save tactic: 4-3-3 Press/);
  });

  it('R588: covers cup/promise snapshot lines, congested run-in & training, GK-only opp attribute diff, clean full-staff review, and full_briefing fallbacks', () => {
    const strongAttrs = {
      pace: 15,
      acceleration: 15,
      stamina: 15,
      jumpingReach: 15,
      determination: 15,
      passing: 15,
      finishing: 15,
      tackling: 15,
      firstTouch: 15,
      decisions: 15,
      workRate: 15,
      offTheBall: 15,
      reflexes: 16,
      handling: 16,
      oneOnOnes: 16,
      aerialReach: 16,
      commandOfArea: 16,
      kicking: 15,
      throwing: 15,
      agility: 15,
      positioning: 16,
      concentration: 16,
      anticipation: 16,
    };
    const strong11: PlayerRecord[] = [
      makePlayer({
        id: 's-gk',
        name: 'GK One',
        position: 'GK',
        positionRatings: { GK: 20 },
        attributes: strongAttrs,
        contractExpiryMonths: 36,
        wagePw: 800,
      }),
      makePlayer({
        id: 's-dr',
        name: 'DR One',
        position: 'DR',
        positionRatings: { DR: 20 },
        attributes: strongAttrs,
        contractExpiryMonths: 36,
        wagePw: 800,
      }),
      makePlayer({
        id: 's-dc1',
        name: 'DC One',
        position: 'DC',
        positionRatings: { DC: 20 },
        attributes: strongAttrs,
        contractExpiryMonths: 36,
        wagePw: 800,
      }),
      makePlayer({
        id: 's-dc2',
        name: 'DC Two',
        position: 'DC',
        positionRatings: { DC: 20 },
        attributes: strongAttrs,
        contractExpiryMonths: 36,
        wagePw: 800,
      }),
      makePlayer({
        id: 's-dl',
        name: 'DL One',
        position: 'DL',
        positionRatings: { DL: 20 },
        attributes: strongAttrs,
        contractExpiryMonths: 36,
        wagePw: 800,
      }),
      makePlayer({
        id: 's-dm',
        name: 'DM One',
        position: 'DM',
        positionRatings: { DM: 20 },
        attributes: strongAttrs,
        contractExpiryMonths: 36,
        wagePw: 800,
      }),
      makePlayer({
        id: 's-mc1',
        name: 'MC One',
        position: 'MC',
        positionRatings: { MC: 20 },
        attributes: strongAttrs,
        contractExpiryMonths: 36,
        wagePw: 800,
      }),
      makePlayer({
        id: 's-mc2',
        name: 'MC Two',
        position: 'MC',
        positionRatings: { MC: 20 },
        attributes: strongAttrs,
        contractExpiryMonths: 36,
        wagePw: 800,
      }),
      makePlayer({
        id: 's-amr',
        name: 'AMR One',
        position: 'AMR',
        positionRatings: { AMR: 20 },
        attributes: strongAttrs,
        contractExpiryMonths: 36,
        wagePw: 800,
      }),
      makePlayer({
        id: 's-aml',
        name: 'AML One',
        position: 'AML',
        positionRatings: { AML: 20 },
        attributes: strongAttrs,
        contractExpiryMonths: 36,
        wagePw: 800,
      }),
      makePlayer({
        id: 's-st',
        name: 'ST One',
        position: 'ST',
        positionRatings: { ST: 20 },
        attributes: strongAttrs,
        contractExpiryMonths: 36,
        wagePw: 800,
      }),
    ];

    // 1. form_and_finances with Cup match, at-risk promise, and empty standing/balance/wage fallbacks
    const finRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: '',
      leagueStandingSub: '',
      wageSpend: '',
      balance: '',
      players: [strong11[0]],
      matches: [
        {
          id: 'm-cup',
          eventNumber: 1,
          date: '10/09/2027',
          competition: 'Croky Cup',
          opponent: 'Deinze',
          venue: 'H',
          result: 'W',
          score: '3 - 1',
          xGFor: 2.2,
          xGAgainst: 0.7,
          possession: 58,
          passCompletion: 84,
          shotsFor: '15 (8)',
          shotsAgainst: '6 (2)',
          cccFor: 3,
          cccAgainst: 1,
          goalTimeline: '',
          potm: '',
          defensiveWatchpoints: '',
          tacticalAudit: '',
        },
      ],
      userQuery: 'How are our finances and recent form?',
      liveGovernance: {
        playerPromiseAudits: [
          {
            playerName: 'ST One',
            promisedPlayingTime: 'Star Player',
            actualMinutesSharePct: 40,
            minutesPlayed: 360,
            status: 'breached',
          },
        ],
      } as never,
    });
    assert.match(finRes.analysisMarkdown, /Cup: 1 GP/);
    assert.match(finRes.analysisMarkdown, /Playing-Time Promise Risks \(1\):.*ST One/);
    assert.equal(finRes.chronicleOutcomeMetric, 'Updated');

    // 2. Congested upcoming fixtures in both fixture_run_in_and_opponent and training_focus + GK-only opp attribute diff
    const congestedFixtures = [
      {
        dateIso: '2027-09-18',
        dateDmy: '18/09/2027',
        opponent: 'Club A',
        venue: 'H',
        competition: 'League',
      },
      {
        dateIso: '2027-09-21',
        dateDmy: '21/09/2027',
        opponent: 'Club B',
        venue: 'A',
        competition: 'Cup',
      },
      {
        dateIso: '2027-09-28',
        dateDmy: '28/09/2027',
        opponent: 'Club C',
        venue: 'H',
        competition: 'League',
      },
    ];
    const runInRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: '',
      leagueStandingSub: '2nd',
      wageSpend: '£8K/wk',
      balance: '£200K',
      players: [strong11[0]], // GK-only so managedXiProfile is null -> hits validOpp-only branch
      matches: [],
      userQuery: 'How tough is our upcoming fixture run-in?',
      hydratedFmSave: {
        decodedPayload: {
          upcomingFixtures: congestedFixtures,
          leagueStanding: {
            nextOpponentStanding: {
              clubName: 'Club A',
              position: 1,
              points: 30,
              played: 12,
              goalDiff: 12,
            },
          },
          nextOpponentScout: {
            clubName: 'Club A',
            last5Results: [
              { result: 'W', score: '2-0', opponent: 'X', venue: 'H' },
              { result: 'D', score: '1-1', opponent: 'Y', venue: 'A' },
            ],
            absences: [],
            outfieldAttributes: {
              pace: 14.2,
              passing: 13.1,
              defending: null,
              aerial: null,
              physical: null,
              mental: null,
            },
          },
        },
      } as never,
    });
    assert.match(runInRes.analysisMarkdown, /\+12 GD/);
    assert.match(runInRes.analysisMarkdown, /Congested \(3d rest\)/);
    assert.match(runInRes.analysisMarkdown, /7d rest/);
    assert.match(runInRes.analysisMarkdown, /Congestion Guidance:/);
    assert.match(runInRes.analysisMarkdown, /Pace: 14\.2/);
    assert.ok(runInRes.immediateClicks.some((c) => c.includes('Plan Rotation Across Congested')));

    const congestedTrainRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: '',
      leagueStandingSub: '2nd',
      wageSpend: '£8K/wk',
      balance: '£200K',
      players: strong11,
      matches: [],
      userQuery: 'What should our weekly training focus be?',
      hydratedFmSave: {
        decodedPayload: {
          upcomingFixtures: congestedFixtures,
        },
      } as never,
    });
    assert.match(congestedTrainRes.analysisMarkdown, /Congested Schedule Priority/);
    assert.equal(congestedTrainRes.chronicleOutcomeMetric, 'Recovery Priority');

    // 3. tactics_and_xi with matching activeTacticPresetId + populated phase instructions, and no-op empty preset
    const activePresetRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: '',
      leagueStandingSub: '1st',
      wageSpend: '£9K/wk',
      balance: '£200K',
      players: strong11,
      matches: [],
      userQuery: 'Show my best XI and tactics',
      activeTacticPresetId: 'p-attack',
      customTacticPresets: [
        {
          id: 'p-attack',
          name: 'Home Press',
          shape: '4-3-3 DM Wide',
          mentality: 'Attacking',
          teamInstructions: {
            inPossession: ['Play Out of Defence'],
            inTransition: ['Counter-Press'],
            outOfPossession: ['High Press'],
          },
        } as never,
      ],
    });
    assert.match(
      activePresetRes.analysisMarkdown,
      /Active Pitch XI Preset \(Home Press\):.*Mentality Attacking · Instructions: IP: Play Out of Defence \| Transition: Counter-Press \| OOP: High Press/,
    );
    assert.match(activePresetRes.analysisMarkdown, /Positional Weak Spots:\*\* None/);

    // 4. Clean strong 11-man squad in full_briefing and loaded-save playbook_guide (0 weak slots, 0 expiring, 0 sell candidates)
    const cleanFullRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KAA Gent (H)',
      leagueStandingSub: '1st',
      wageSpend: '£9K/wk',
      balance: '£400K',
      players: strong11,
      matches: [],
      userQuery: '',
    });
    assert.equal(cleanFullRes.screenDetected, 'Offline DoF & Tactical Briefing');
    assert.ok(cleanFullRes.immediateClicks.length > 0);

    const strongPlaybookRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KAA Gent (H)',
      leagueStandingSub: '1st',
      wageSpend: '£9K/wk',
      balance: '£400K',
      players: strong11,
      matches: [],
      userQuery: 'Explain the FM27 Playbook v2.0 dual-phase guide',
    });
    assert.ok(
      strongPlaybookRes.immediateClicks.some((c) =>
        c.includes('Focus Tactical Effectiveness Across Both Phases'),
      ),
    );

    // 5. Empty shortlist with strong11 (weakSlots.length === 0), empty no-op preset, and Next Opponent fallback
    const emptyShortlistStrongRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: '',
      leagueStandingSub: '1st',
      wageSpend: '£9K/wk',
      balance: '£400K',
      players: strong11,
      matches: [],
      userQuery: 'Review our shortlist targets',
      trackedTargets: [],
    });
    assert.doesNotMatch(emptyShortlistStrongRes.analysisMarkdown, /Priority Tactical Gaps:/);

    const noopPresetRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: '',
      leagueStandingSub: '1st',
      wageSpend: '£9K/wk',
      balance: '£400K',
      players: strong11,
      matches: [],
      userQuery: 'Show my best XI and tactics',
      applyToAnalystOnly: false,
      customTacticPresets: [
        {
          id: 'p-empty',
          name: 'Blank',
          shape: '4-3-3 DM Wide',
          mentality: '',
          teamInstructions: { inPossession: [], inTransition: [], outOfPossession: [] },
        } as never,
      ],
    });
    assert.doesNotMatch(noopPresetRes.analysisMarkdown, /Active Pitch XI Preset/);

    const fallbackOppRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: '',
      leagueStandingSub: '1st',
      wageSpend: '£9K/wk',
      balance: '£400K',
      players: strong11,
      matches: [],
      userQuery: 'Scout our next opponent',
    });
    assert.equal(fallbackOppRes.chronicleOutcomeMetric, 'Next Opponent');

    // 6. Non-zero saved tactic slot fallback + clean full backroom staff review (0 actions)
    const fullStaffRoles = [
      'Manager',
      'Assistant Manager',
      'Director of Football',
      'Technical Director',
      'Head of Youth Development',
      'Chief Scout',
      'Scout',
      'Head Physio',
      'Physio',
      'Doctor',
      'Head of Sports Science',
      'Sports Scientist',
      'Performance Analyst',
      'Recruitment Analyst',
      'Loan Manager',
      'Goalkeeping Coach',
      'Fitness Coach',
      'Set Piece Coach',
      'Coach',
      'Coach',
      'Coach',
    ];
    const cleanStaff = fullStaffRoles.map((role, idx) => ({
      id: `cs-${idx}`,
      name: `Staff ${idx + 1}`,
      role,
      age: 38,
      nation: 'BEL',
      wagePw: 300,
      expires: '30/06/2030',
      notes: '',
      attributes: {
        attacking: 16,
        defending: 16,
        fitness: 16,
        goalkeeping: 16,
        tactical: 16,
        technical: 16,
        mental: 16,
        workingWithYoungsters: 16,
        determination: 16,
        levelOfDiscipline: 16,
        motivating: 16,
        judgingPlayerAbility: 16,
        judgingPlayerPotential: 16,
        physiotherapy: 16,
        sportsScience: 16,
        analysingData: 16,
      },
    }));
    const cleanStaffRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KAA Gent (H)',
      leagueStandingSub: '1st',
      wageSpend: '£9K/wk',
      balance: '£400K',
      players: strong11,
      matches: [],
      staff: cleanStaff as never,
      userQuery: 'Audit our backroom staff',
    });
    assert.match(cleanStaffRes.analysisMarkdown, /Headline Verdict \(21 staff\):/);
    assert.ok(
      cleanStaffRes.immediateClicks.some((c) =>
        c.includes('Check Training Star Ratings & Coach Workloads'),
      ),
    );

    const slot2FullRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '--',
      nextFixture: 'KAA Gent (H)',
      leagueStandingSub: '1st',
      wageSpend: '£9K/wk',
      balance: '£400K',
      players: strong11,
      matches: [
        {
          id: 'm-old',
          eventNumber: 1,
          date: '10/09/2025',
          competition: 'Eerste Nationale VV',
          opponent: 'Deinze',
          venue: 'H',
          result: 'W',
          score: '2 - 0',
          xGFor: 1.5,
          xGAgainst: 0.4,
          possession: 55,
          passCompletion: 82,
          shotsFor: '10 (5)',
          shotsAgainst: '4 (1)',
          cccFor: 2,
          cccAgainst: 0,
          goalTimeline: '',
          potm: '',
          defensiveWatchpoints: '',
          tacticalAudit: '',
        },
      ],
      selectedSavedTacticIndex: 1,
      hydratedFmSave: {
        lastMatchTactic: {
          tacticName: 'Slot 1 Fallback',
          inPossessionFormation: '4-3-3 DM Wide',
          outOfPossessionFormation: '4-5-1',
          mentality: 'Positive',
          styleName: 'Gegenpress',
          tacticalEffectivenessScore: 80,
        },
        decodedPayload: {
          tactics: [{ name: 'Slot 1' }, { name: 'Slot 2' }],
        },
      } as never,
      userQuery: 'How are our finances and form?',
    });
    assert.doesNotMatch(slot2FullRes.analysisMarkdown, /Slot 1 Fallback/);

    // 7. Unknown-date competitive match fallback (compSummary.played > 0), sanitized network error fallbackReason, and empty nonNegotiables playbook
    const emptyNonNegStore = new Map<string, string>();
    emptyNonNegStore.set(
      PERSONAL_PLAYBOOK_STORAGE_KEY,
      JSON.stringify({
        activePlaybookId: 'pb-minimal',
        customPlaybooks: [
          {
            id: 'pb-minimal',
            name: 'Minimal Playbook',
            summary: 'No rules',
            preferredShape: '4-3-3 DM Wide',
            nonNegotiables: [],
            transferRules: [],
            squadRules: [],
            isBuiltIn: false,
          },
        ],
      }),
    );
    const minimalStorage = {
      getItem: (k: string) => emptyNonNegStore.get(k) ?? null,
      setItem: (k: string, v: string) => {
        emptyNonNegStore.set(k, v);
      },
      removeItem: (k: string) => {
        emptyNonNegStore.delete(k);
      },
    };
    const fallbackMatchRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KAA Gent (H)',
      leagueStandingSub: '5th',
      wageSpend: '£9K/wk',
      balance: '£200K',
      players: [
        makePlayer({
          id: 'p-nan',
          name: 'NaN Rating Player',
          position: 'MC',
          rating: Number.NaN,
          apps: '',
          expires: '',
          contractExpiryMonths: 4,
        }),
      ],
      matches: [
        {
          id: 'm-undated',
          eventNumber: 1,
          date: '',
          competition: 'Eerste Nationale VV',
          opponent: 'Deinze',
          venue: 'A',
          result: 'L',
          score: '0 - 2',
          xGFor: 0.4,
          xGAgainst: 2.1,
          possession: 44,
          passCompletion: 76,
          shotsFor: '5 (1)',
          shotsAgainst: '14 (6)',
          cccFor: 0,
          cccAgainst: 3,
          goalTimeline: '',
          potm: '',
          defensiveWatchpoints: '',
          tacticalAudit: '',
        },
      ],
      fallbackReason: 'Network error contacting upstream...',
      storage: minimalStorage,
      userQuery: 'How are our finances and form?',
    });
    assert.match(fallbackMatchRes.analysisMarkdown, /Live AI Analyst is unavailable right now/);
    assert.match(fallbackMatchRes.analysisMarkdown, /No competitive matches logged yet/);

    const nanPlayerRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KAA Gent (H)',
      leagueStandingSub: '5th',
      wageSpend: '£9K/wk',
      balance: '£200K',
      players: [
        makePlayer({
          id: 'p-nan',
          name: 'NaN Rating Player',
          position: 'MC',
          rating: Number.NaN,
          apps: '',
          expires: '',
          contractExpiryMonths: 4,
        }),
      ],
      matches: [],
      storage: minimalStorage,
      userQuery: 'Evaluate NaN Rating Player',
    });
    assert.match(nanPlayerRes.analysisMarkdown, /Avg Rating --/);
    assert.match(nanPlayerRes.analysisMarkdown, /Expires -- \(4m left\)/);
  });

  it('R607: guards incomplete player_evaluation stats, gates trialist/loanee renewals, uses canonical expiry dates, filters unavailable shortlist targets with Club DNA weights, scrubs CA/PA, and fills 11-player XI with U21 cover', () => {
    // 1. Incomplete player_evaluation fields (undefined/NaN) + CA/PA scrubbing + trialist/loanee renewal gating
    const incompleteTrialist = makePlayer({
      id: 'r607-trialist',
      name: 'Trialist CA 145',
      position: 'ST',
      onTrial: true,
      contractExpiryMonths: 2,
      expires: '30/11/2027',
      age: Number.NaN,
      minutes: undefined as unknown as number,
      goals: undefined as unknown as number,
      xG: undefined as unknown as number,
      assists: Number.NaN,
      xA: Number.NaN,
      rating: Number.NaN,
    });
    const incomingLoanee = makePlayer({
      id: 'r607-loanee',
      name: 'Loanee Winger',
      position: 'AMR',
      onLoan: true,
      onTrial: false,
      contractExpiryMonths: 3,
      expires: '31/12/2027',
    });
    const expiresOnlyPermanent = makePlayer({
      id: 'r607-perm',
      name: 'Permanent Expirer',
      position: 'MC',
      onLoan: false,
      onTrial: false,
      expires: '30/11/2027',
      contractExpiryMonths: undefined,
    });

    const evalTrialist = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KAA Gent (H)',
      leagueStandingSub: '4th',
      wageSpend: '£9K/wk',
      balance: '£250K',
      players: [incompleteTrialist, incomingLoanee, expiresOnlyPermanent],
      matches: [],
      storage: null,
      userQuery: 'Evaluate Trialist CA 145',
    });
    assert.equal(evalTrialist.analysisMarkdown.includes('NaN'), false);
    assert.equal(evalTrialist.analysisMarkdown.includes('CA 145'), false);
    assert.equal(evalTrialist.chronicleTitle.includes('CA 145'), false);
    assert.ok(evalTrialist.analysisMarkdown.includes('Goals -- vs -- xG (--)'));
    assert.ok(evalTrialist.analysisMarkdown.includes('Assists -- vs -- xA'));
    assert.ok(evalTrialist.analysisMarkdown.includes('[redacted]'));
    assert.equal(
      evalTrialist.immediateClicks.some((c) => c.includes('Offer New Contract')),
      false,
      'Trialist must never receive Offer New Contract click',
    );
    assert.equal(
      evalTrialist.immediateClicks.some((c) => c.includes('CA 145')),
      false,
      'immediateClicks must redact raw CA/PA tokens',
    );

    const evalLoanee = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KAA Gent (H)',
      leagueStandingSub: '4th',
      wageSpend: '£9K/wk',
      balance: '£250K',
      players: [incompleteTrialist, incomingLoanee, expiresOnlyPermanent],
      matches: [],
      storage: null,
      userQuery: 'Evaluate Loanee Winger',
    });
    assert.equal(
      evalLoanee.immediateClicks.some((c) => c.includes('Offer New Contract')),
      false,
      'Incoming loanee must never receive Offer New Contract click',
    );

    const evalPermanent = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KAA Gent (H)',
      leagueStandingSub: '4th',
      wageSpend: '£9K/wk',
      balance: '£250K',
      players: [incompleteTrialist, incomingLoanee, expiresOnlyPermanent],
      matches: [],
      storage: null,
      userQuery: 'Evaluate Permanent Expirer',
    });
    assert.ok(
      evalPermanent.immediateClicks.some((c) => c.includes('Offer New Contract')),
      'Permanent player with expires date <= 6m must receive Offer New Contract click',
    );
    assert.ok(evalPermanent.analysisMarkdown.includes('(3m left)'));

    // 2. getExpiringSoon & getContractLines exclude trialists/loanees and include expires-only permanent players
    const contractsRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KAA Gent (H)',
      leagueStandingSub: '4th',
      wageSpend: '£9K/wk',
      balance: '£250K',
      players: [incompleteTrialist, incomingLoanee, expiresOnlyPermanent],
      matches: [],
      storage: null,
      userQuery: 'Which player contracts expire soon?',
    });
    assert.ok(contractsRes.analysisMarkdown.includes('1 Expiring ≤ 6 Months'));
    assert.ok(contractsRes.analysisMarkdown.includes('Permanent Expirer (MC,'));
    assert.ok(contractsRes.analysisMarkdown.includes('3m left)'));
    assert.equal(contractsRes.analysisMarkdown.includes('Loanee Winger'), false);
    assert.equal(contractsRes.analysisMarkdown.includes('Trialist'), false);

    // 3. shortlist_and_recruitment excludes not_interested/dismissed, loads Club DNA weights safely, guards sparse RecruitmentCase, scrubs PA 182
    const storageMap = new Map<string, string>([
      [
        'fm27_shortlist_agent_quotes_v1',
        JSON.stringify({
          '701': {
            targetUid: 701,
            interest: 'not_interested',
            dealType: 'free',
            quotedWagePw: 500,
            quotedFee: 0,
            updatedAt: '2027-09-15',
          },
          '702': {
            targetUid: 702,
            interest: 'interested',
            dealType: 'free',
            quotedWagePw: 500,
            quotedFee: 0,
            dismissReason: 'too_expensive',
            dismissedAt: '2027-09-15',
            updatedAt: '2027-09-15',
          },
        }),
      ],
      [
        'fm27_club_dna_weights_v3',
        JSON.stringify({
          physicalIntensity: 10,
          technicalSecurity: 10,
          tacticalDiscipline: 10,
          aerialDominance: 70,
        }),
      ],
    ]);
    const customStorage = {
      getItem: (key: string) => storageMap.get(key) ?? null,
    };
    const shortlistTargets = [
      {
        uid: 701,
        name: 'NotInterested Target',
        primaryPosition: 'ST',
        age: 23,
        nationality: 'Belgium',
        currentClub: 'Deinze',
        isFreeAgent: true,
        transferValue: 0,
        currentWagePw: 400,
        attributes: { pace: 18, finishing: 18, jumpingReach: 16 },
      },
      {
        uid: 702,
        name: 'Dismissed Target',
        primaryPosition: 'ST',
        age: 24,
        nationality: 'Belgium',
        currentClub: 'Lokeren',
        isFreeAgent: true,
        transferValue: 0,
        currentWagePw: 400,
        attributes: { pace: 17, finishing: 17, jumpingReach: 16 },
      },
      {
        uid: 703,
        name: 'Active Aerial Striker',
        primaryPosition: 'ST',
        age: 22,
        nationality: 'Belgium',
        currentClub: 'Lommel',
        isFreeAgent: true,
        transferValue: 0,
        currentWagePw: 450,
        attributes: { pace: 14, finishing: 14, jumpingReach: 19, heading: 18, strength: 18 },
      },
    ];
    const sparseCases = [
      {
        id: 'rc-sparse',
        playerName: 'Sparse Target PA 182',
      },
    ] as never;

    const shortlistRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KAA Gent (H)',
      leagueStandingSub: '4th',
      wageSpend: '£9K/wk',
      balance: '£250K',
      players: [expiresOnlyPermanent],
      matches: [],
      trackedTargets: shortlistTargets as never,
      recruitmentCases: sparseCases,
      storage: customStorage as never,
      userQuery: 'Who should we sign from our shortlist?',
    });
    assert.equal(shortlistRes.analysisMarkdown.includes('NotInterested Target'), false);
    assert.equal(shortlistRes.analysisMarkdown.includes('Dismissed Target'), false);
    assert.ok(shortlistRes.analysisMarkdown.includes('Active Aerial Striker'));
    assert.ok(shortlistRes.analysisMarkdown.includes('1 tracked targets'));
    assert.equal(shortlistRes.analysisMarkdown.includes('undefined'), false);
    assert.equal(shortlistRes.analysisMarkdown.includes('PA 182'), false);
    assert.ok(shortlistRes.analysisMarkdown.includes('[redacted]'));

    // Throwing storage must not crash Club DNA loading
    const throwingStorage = {
      getItem: () => {
        throw new Error('SecurityError');
      },
    };
    const resilientShortlist = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KAA Gent (H)',
      leagueStandingSub: '4th',
      wageSpend: '£9K/wk',
      balance: '£250K',
      players: [expiresOnlyPermanent],
      matches: [],
      trackedTargets: [shortlistTargets[2]] as never,
      storage: throwingStorage as never,
      userQuery: 'Who should we sign from our shortlist?',
    });
    assert.ok(resilientShortlist.analysisMarkdown.includes('Active Aerial Striker'));

    // 4. 10 active first-team players + 2 trialists + 1 eligible U21 striker => full 11/11 XI
    const tenPositions = ['GK', 'DR', 'DC', 'DC', 'DL', 'DM', 'MC', 'MC', 'AMR', 'AML'];
    const tenPlusTrialists = [
      ...tenPositions.map((pos, idx) =>
        makePlayer({
          id: `r607-ft-${idx}`,
          uid: 8001 + idx,
          name: `Senior ${idx + 1}`,
          position: pos,
          positionRatings: { [pos]: 20 },
          teamSlot: 0,
          onTrial: false,
        }),
      ),
      makePlayer({
        id: 'r607-t1',
        uid: 8051,
        name: 'Trialist One',
        position: 'ST',
        positionRatings: { ST: 20 },
        teamSlot: 0,
        onTrial: true,
      }),
      makePlayer({
        id: 'r607-t2',
        uid: 8052,
        name: 'Trialist Two',
        position: 'MC',
        positionRatings: { MC: 20 },
        teamSlot: 0,
        onTrial: true,
      }),
      makePlayer({
        id: 'r607-u21',
        uid: 8061,
        name: 'Youth Cover ST',
        position: 'ST',
        positionRatings: { ST: 20 },
        teamSlot: 1,
        onTrial: false,
      }),
    ];
    const xiRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KAA Gent (H)',
      leagueStandingSub: '4th',
      wageSpend: '£9K/wk',
      balance: '£250K',
      players: tenPlusTrialists,
      matches: [],
      storage: null,
      userQuery: 'What is our best Starting XI?',
    });
    assert.ok(xiRes.analysisMarkdown.includes('11/11 filled slots'));
    assert.ok(xiRes.analysisMarkdown.includes('Youth Cover ST'));
    assert.equal(xiRes.analysisMarkdown.includes('Trialist One'), false);
    assert.equal(xiRes.analysisMarkdown.includes('Trialist Two'), false);
  });

  it('R613: excludes trialists, incoming loanees, and unencoded zero contract windows from expiring-contract alerts and renewal clicks', () => {
    const permanentExpiring = makePlayer({
      id: 'r613-perm-exp',
      name: 'Verified Expiring Perm',
      position: 'MC',
      onTrial: false,
      onLoan: false,
      expires: '31/12/2027',
      contractExpiryMonths: 3,
      ability: 4.0,
    });
    const permanentZeroUnencoded = makePlayer({
      id: 'r613-perm-zero',
      name: 'Unencoded Zero Perm',
      position: 'DC',
      onTrial: false,
      onLoan: false,
      expires: '',
      contractExpiryMonths: 0,
      ability: 3.5,
    });
    const incomingLoanee = makePlayer({
      id: 'r613-loanee',
      name: 'Borrowed Midfielder',
      position: 'MC',
      onTrial: false,
      onLoan: true,
      expires: '31/12/2027',
      contractExpiryMonths: 3,
      ability: 4.0,
    });
    const trialist = makePlayer({
      id: 'r613-trialist',
      name: 'Unsigned Trialist',
      position: 'ST',
      onTrial: true,
      onLoan: false,
      expires: '31/12/2027',
      contractExpiryMonths: 1,
      ability: 4.5,
    });

    const baseInput = {
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KAA Gent (H)',
      leagueStandingSub: '4th',
      wageSpend: '£9K/wk',
      balance: '£250K',
      players: [permanentExpiring, permanentZeroUnencoded, incomingLoanee, trialist],
      matches: [],
      storage: null,
    };

    const contractRes = buildOfflineTacticalBriefing({
      ...baseInput,
      userQuery: 'Which contracts are expiring soon?',
    });
    assert.ok(contractRes.analysisMarkdown.includes('Verified Expiring Perm'));
    assert.equal(contractRes.analysisMarkdown.includes('Unencoded Zero Perm'), false);
    assert.equal(contractRes.analysisMarkdown.includes('Borrowed Midfielder'), false);
    assert.equal(contractRes.analysisMarkdown.includes('Unsigned Trialist'), false);

    for (const excludedName of [
      'Unencoded Zero Perm',
      'Borrowed Midfielder',
      'Unsigned Trialist',
    ]) {
      const evalRes = buildOfflineTacticalBriefing({
        ...baseInput,
        userQuery: `Evaluate ${excludedName}`,
      });
      assert.equal(
        evalRes.immediateClicks.some((c) => c.includes('Offer New Contract')),
        false,
        `Expected no Offer New Contract click for ${excludedName}`,
      );
    }

    const permEvalRes = buildOfflineTacticalBriefing({
      ...baseInput,
      userQuery: 'Evaluate Verified Expiring Perm',
    });
    assert.equal(
      permEvalRes.immediateClicks.some((c) =>
        c.includes('Offer New Contract (Verified Expiring Perm)'),
      ),
      true,
    );
  });

  it('R641: set_pieces briefing omits verification tier and build prefixes by default and includes them when developerDiagnosticsEnabled is true', () => {
    const baseInput = {
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KAA Gent (H)',
      leagueStandingSub: '3rd',
      wageSpend: '£8K/wk',
      balance: '£200K',
      players: [
        makePlayer({
          id: 'sp-1',
          name: 'Corner Taker',
          position: 'M (C)',
          attributes: { corners: 16, crossing: 15, jumpingReach: 11, heading: 10 },
        }),
        makePlayer({
          id: 'sp-2',
          name: 'Aerial Giant',
          position: 'D (C)',
          attributes: { jumpingReach: 17, heading: 16, bravery: 15, strength: 16 },
        }),
      ],
      matches: [],
      userQuery: 'Who should take our corners and set pieces?',
    };

    const defaultRes = buildOfflineTacticalBriefing(baseInput);
    assert.equal(defaultRes.screenDetected, 'Local Briefing — Set Pieces');
    assert.doesNotMatch(
      defaultRes.analysisMarkdown,
      /\*\*(?:Developer Primary|Reproducible Test|Community Benchmark|Personal Heuristic) \(v27\.\d+(?:\.\d+)?\):\*\*/,
    );

    const diagnosticsRes = buildOfflineTacticalBriefing({
      ...baseInput,
      developerDiagnosticsEnabled: true,
    });
    assert.equal(diagnosticsRes.screenDetected, 'Local Briefing — Set Pieces');
    assert.match(
      diagnosticsRes.analysisMarkdown,
      /\*\*(?:Developer Primary|Reproducible Test|Community Benchmark|Personal Heuristic) \(v27\.\d+(?:\.\d+)?\):\*\*/,
    );
  });

  it('R664: routes shortlist affordability to shortlist_and_recruitment, fatigue playbook chip to playbook_guide, empty-save How do I queries to Playbook, and stops follow-ups at full_briefing', () => {
    // 1. Shortlist affordability routes to shortlist_and_recruitment while generic budget stays form_and_finances
    assert.equal(
      classifyOfflineBriefingIntent('Which shortlisted strikers can we afford?'),
      'shortlist_and_recruitment',
    );
    assert.equal(
      classifyOfflineBriefingIntent('Show affordable shortlisted targets for right-back'),
      'shortlist_and_recruitment',
    );
    assert.equal(
      classifyOfflineBriefingIntent('Which free agents can we afford?'),
      'shortlist_and_recruitment',
    );
    assert.equal(
      classifyOfflineBriefingIntent('Can we afford a new striker this window?'),
      'form_and_finances',
    );

    // 2. Built-in double-gameweek fatigue & substitutions chip routes to playbook_guide
    assert.equal(
      classifyOfflineBriefingIntent('How do I manage double-gameweek fatigue and substitutions?'),
      'playbook_guide',
    );
    assert.equal(
      classifyOfflineBriefingIntent('Explain how FM27 injury recovery works'),
      'playbook_guide',
    );

    // 3. Empty-save general "How do I..." queries answer from Playbook; club-specific prompts still await save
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
    for (const generalQuery of [
      'How do I set up attacking corners in FM27?',
      'How do I manage double-gameweek fatigue and substitutions?',
      'How do I use Dual-Phase IP/OOP tactics?',
    ]) {
      const res = buildOfflineTacticalBriefing({ ...emptyBase, userQuery: generalQuery });
      assert.match(
        res.screenDetected,
        /^Local Briefing — Playbook \(/,
        `Expected Playbook answer for "${generalQuery}" on empty save`,
      );
    }
    for (const clubPrompt of [
      'Can I afford a new striker?',
      'Do I have enough wage room right now?',
      'Should I start my backup keeper?',
      'Audit my squad contracts',
    ]) {
      const res = buildOfflineTacticalBriefing({ ...emptyBase, userQuery: clubPrompt });
      assert.equal(
        res.screenDetected,
        'Offline Briefing — Awaiting .fm Save',
        `Expected awaiting-save notice for "${clubPrompt}"`,
      );
    }

    // 4. Short follow-up after a full_briefing turn does not skip back to an older unrelated intent
    const squad = [
      makePlayer({ id: 'p-1', name: 'Jan Keeper', position: 'GK', status: 'Injured' }),
      makePlayer({ id: 'p-2', name: 'Bram Striker', position: 'ST (C)' }),
    ];
    const followUpRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KAA Gent (H)',
      leagueStandingSub: '3rd',
      wageSpend: '£8K/wk',
      balance: '£200K',
      players: squad,
      matches: [],
      userQuery: 'Tell me more',
      priorTurnsForHistory: [
        {
          id: 'u-old',
          role: 'user',
          userText: 'Who is injured right now?',
        },
        {
          id: 'a-old',
          role: 'assistant',
          screenDetected: 'Local Briefing — Injuries & Availability',
        },
        {
          id: 'u-full',
          role: 'user',
          userText: 'Give me a full briefing',
        },
        {
          id: 'a-full',
          role: 'assistant',
          screenDetected: 'Local Briefing — Full Club Overview',
        },
      ],
    });
    assert.notEqual(followUpRes.screenDetected, 'Local Briefing — Injuries & Availability');
    assert.equal(followUpRes.screenDetected, 'Offline DoF & Tactical Briefing');
  });

  it('R664: guards missing player names and undefined scout arrays, validates customSlots overrides, and uses canonical loan/trial wages in player_evaluation', () => {
    const namelessPlayer = {
      ...makePlayer({ id: 'no-name', name: 'Temp', position: 'D (C)', uid: 901 }),
      name: undefined as unknown as string,
    };
    const starterGk = makePlayer({ id: 'gk-1', name: 'Jan Keeper', position: 'GK', uid: 101 });
    const starterSt = makePlayer({
      id: 'st-1',
      name: 'Bram Striker',
      position: 'ST (C)',
      uid: 102,
    });
    const injuredSub = makePlayer({
      id: 'inj-1',
      name: 'Injured Sub',
      position: 'ST (C)',
      status: 'Injured',
      uid: 103,
    });
    const trialistSub = makePlayer({
      id: 'tri-1',
      name: 'Trialist Forward',
      position: 'ST (C)',
      onTrial: true,
      wagePw: 1200,
      expires: '30/06/2029',
      uid: 104,
    });
    const loaneePlayer = makePlayer({
      id: 'loan-1',
      name: 'Lucas Loanee',
      position: 'AM (C)',
      onLoan: true,
      wagePw: 15000,
      expires: '30/06/2030',
      loanDetails: {
        parentClub: 'Club Brugge',
        parentClubUid: 500,
        loanStart: '01/07/2027',
        loanEnd: '30/06/2028',
        loanMonthsLeft: 9,
        parentWagePw: 15000,
        borrowerWagePw: 2500,
        wageSharePct: 17,
      },
      uid: 105,
    });

    // 1. Missing player name + undefined scout arrays must not throw (both opponent scouting and availability)
    const oppRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KAA Gent (H)',
      leagueStandingSub: '3rd',
      wageSpend: '£8K/wk',
      balance: '£200K',
      players: [namelessPlayer, starterGk, starterSt],
      matches: [],
      userQuery: 'Scout our next opponent',
      hydratedFmSave: {
        activeSuspensions: [
          {
            playerUid: 901,
            playerName: 'Unnamed Ban',
            competitionName: 'League',
            matchesRemaining: 1,
            scope: 'all_competitions',
            reason: 'Red Card',
          },
        ],
        decodedPayload: {
          nextOpponentScout: {
            clubUid: 77,
            clubName: 'KAA Gent',
            last5Results: undefined as unknown as [],
            absences: undefined as unknown as [],
            outfieldAttributes: null,
            source: 'full_sync',
          },
        },
      } as never,
    });
    assert.equal(oppRes.screenDetected, 'Local Briefing — Fixture Run-In & Opponent Scouting');
    assert.match(oppRes.analysisMarkdown, /No recent match results decoded/);
    assert.match(oppRes.analysisMarkdown, /None reported in decoded scout report/);

    const availRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KAA Gent (H)',
      leagueStandingSub: '3rd',
      wageSpend: '£8K/wk',
      balance: '£200K',
      players: [namelessPlayer, starterGk, starterSt],
      matches: [],
      userQuery: 'Who is injured or banned right now?',
      hydratedFmSave: {
        activeSuspensions: [
          {
            playerUid: 901,
            playerName: 'Unnamed Ban',
            competitionName: 'League',
            matchesRemaining: 1,
            scope: 'all_competitions',
            reason: 'Red Card',
          },
        ],
      } as never,
    });
    assert.equal(availRes.screenDetected, 'Local Briefing — Injuries & Availability');

    // 2. Manual customSlots overrides exclude injured & trialist players and never duplicate starters
    const xiRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KAA Gent (H)',
      leagueStandingSub: '3rd',
      wageSpend: '£8K/wk',
      balance: '£200K',
      players: [starterGk, starterSt, injuredSub, trialistSub, loaneePlayer],
      matches: [],
      userQuery: 'Show our Best XI',
      customSlots: [
        { slotId: 'ST', playerId: injuredSub.id },
        { slotId: 'AMR', playerId: trialistSub.id },
      ],
    });
    assert.equal(xiRes.analysisMarkdown.includes('Injured Sub'), false);
    assert.equal(xiRes.analysisMarkdown.includes('Trialist Forward'), false);

    // 3. player_evaluation renders borrowerWagePw and loanEnd for incoming loanees, omits wages for trialists
    const loanEval = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KAA Gent (H)',
      leagueStandingSub: '3rd',
      wageSpend: '£8K/wk',
      balance: '£200K',
      players: [starterGk, loaneePlayer, trialistSub],
      matches: [],
      userQuery: 'Evaluate Lucas Loanee',
    });
    assert.match(loanEval.analysisMarkdown, /Incoming Loan/);
    assert.match(loanEval.analysisMarkdown, /£2\.50K\/wk/);
    assert.match(loanEval.analysisMarkdown, /30\/06\/2028 \(9m left\)/);
    assert.equal(/£15(?:[,.]0)?0?K\/wk/i.test(loanEval.analysisMarkdown), false);
    assert.equal(loanEval.analysisMarkdown.includes('30/06/2030'), false);

    const trialEval = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KAA Gent (H)',
      leagueStandingSub: '3rd',
      wageSpend: '£8K/wk',
      balance: '£200K',
      players: [starterGk, loaneePlayer, trialistSub],
      matches: [],
      userQuery: 'Evaluate Trialist Forward',
    });
    assert.match(trialEval.analysisMarkdown, /On Trial/);
    assert.equal(trialEval.analysisMarkdown.includes('£1.2K/wk'), false);
    assert.equal(trialEval.analysisMarkdown.includes('30/06/2029'), false);
  });

  it('R690: routes named-player set-piece, injury/suspension, opponent-absence, and loaded-squad mechanics queries accurately', () => {
    const squad: PlayerRecord[] = [
      makePlayer({
        id: 'p-ackx',
        name: 'Wolf Ackx',
        position: 'ST (C)',
      }),
      makePlayer({
        id: 'p-karinda',
        name: 'Nathan Karinda',
        position: 'AM (RL)',
      }),
    ];

    // 1. Named-player set-piece queries route to set_pieces instead of player_evaluation
    assert.equal(
      classifyOfflineBriefingIntent('Should Wolf Ackx take corners or penalties?', null, squad),
      'set_pieces',
    );
    assert.equal(
      classifyOfflineBriefingIntent(
        'Is Nathan Karinda a good near post corner threat?',
        null,
        squad,
      ),
      'set_pieces',
    );

    // 2. Named-player injury/suspension queries route to injuries_and_availability
    assert.equal(
      classifyOfflineBriefingIntent('Is Wolf Ackx injured or suspended for Sunday?', null, squad),
      'injuries_and_availability',
    );
    assert.equal(
      classifyOfflineBriefingIntent('Check Nathan Karinda fitness and fatigue status', null, squad),
      'injuries_and_availability',
    );

    // 3. Opponent absence mentioning a matching squad surname routes to fixture_run_in_and_opponent
    assert.equal(
      classifyOfflineBriefingIntent(
        "Are the opponent's injured striker Ackx and suspended winger out?",
        null,
        squad,
      ),
      'fixture_run_in_and_opponent',
    );

    // 4. Explicit playbook_guide stays ahead of injuries_and_availability even with a named player
    assert.equal(
      classifyOfflineBriefingIntent(
        'Explain how to manage double-gameweek fatigue and substitutions for Wolf Ackx',
        null,
        squad,
      ),
      'playbook_guide',
    );

    // 5. General FM27 mechanics queries with a loaded squad route to playbook_guide via KB fallback
    assert.equal(
      classifyOfflineBriefingIntent('How does pressing work in FM27?', null, squad),
      'playbook_guide',
    );

    // 6. Vague club-specific queries with a loaded squad stay on full_briefing
    assert.equal(
      classifyOfflineBriefingIntent('How do we look right now?', null, squad),
      'full_briefing',
    );

    // 7. Plain named-player evaluation still routes to player_evaluation
    assert.equal(
      classifyOfflineBriefingIntent('Evaluate Wolf Ackx for us', null, squad),
      'player_evaluation',
    );
  });

  it('R743: renders decoded budgets, positive/negative wage headroom, and cash runway in form_and_finances while keeping full_briefing compact', () => {
    const squad: PlayerRecord[] = [
      makePlayer({ id: 'gk-1', name: 'Jan Keeper', position: 'GK', positionRatings: { GK: 20 } }),
      makePlayer({ id: 'st-1', name: 'Lars Striker', position: 'ST', positionRatings: { ST: 20 } }),
    ];

    // 1. Populated EUR finances + Warning runway
    const populatedRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KVK Ninove (H)',
      leagueStandingSub: '3rd in 1e Nationale',
      wageSpend: '€18.4K/wk',
      balance: '€245K',
      players: squad,
      matches: [],
      userQuery: 'How are our finances, wage budget, and cash runway looking?',
      hydratedFmSave: {
        balanceLabel: '€245K',
        wageComplianceLabel: '€18.4K / €20.0K/wk (+€1.60K/wk)',
        financialRunway: {
          currentBalance: 245000,
          monthlyBurnRate: -18500,
          runwayMonths: 13,
          status: 'Warning',
        },
        decodedPayload: {
          meta: {
            clubName: 'KVV Zelzate',
            managerName: 'Bobby Dean',
            gameDateDmy: '15/09/2027',
            gameDateIso: '2027-09-15',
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
    });

    assert.equal(populatedRes.screenDetected, 'Local Briefing — Form & Finances');
    assert.match(populatedRes.analysisMarkdown, /Budgets & Wage Headroom:/);
    assert.match(populatedRes.analysisMarkdown, /Transfer Budget Remaining €50K/);
    assert.match(populatedRes.analysisMarkdown, /Weekly Wage Budget €20\.0K\/wk/);
    assert.match(populatedRes.analysisMarkdown, /Weekly Wage Headroom \+€1\.60K\/wk/);
    assert.match(populatedRes.analysisMarkdown, /Cash Runway:/);
    assert.match(populatedRes.analysisMarkdown, /Status Warning/);
    assert.match(populatedRes.analysisMarkdown, /Monthly Burn -€18,500\/mo/);
    assert.match(populatedRes.analysisMarkdown, /Runway 13 months remaining/);
    assert.doesNotMatch(populatedRes.analysisMarkdown, /\b(NaN|undefined|null)\b/);
    assert.equal(populatedRes.accuracyWarnings, undefined);
    assert.equal(
      checkFm27ResponseWarnings(populatedRes.analysisMarkdown, { expectedCurrencySymbol: '€' })
        .passed,
      true,
    );

    // 2. Negative weekly wage headroom + positive cashflow sentinel (999) in USD
    const overBudgetRes = buildOfflineTacticalBriefing({
      clubName: 'Seattle Sounders FC',
      saveDate: '04/03/2028',
      nextFixture: 'LAFC (H)',
      leagueStandingSub: '4th in Western Conference',
      wageSpend: '$215K/wk',
      balance: '$9.40M',
      players: squad,
      matches: [],
      userQuery: 'Check our club finances and wage headroom',
      hydratedFmSave: {
        balanceLabel: '$9.40M',
        wageComplianceLabel: '$215.0K / $200.0K/wk (-$15.0K/wk)',
        financialRunway: {
          currentBalance: 9400000,
          monthlyBurnRate: 120000,
          runwayMonths: 999,
          status: 'Healthy',
        },
        decodedPayload: {
          meta: {
            clubName: 'Seattle Sounders FC',
            managerName: 'Coach',
            gameDateDmy: '04/03/2028',
            gameDateIso: '2028-03-04',
            saveName: 'sounders.fm',
          },
          finances: {
            balance: 9400000,
            wagePayrollWeekly: 215000,
            wageBudgetWeekly: 200000,
            transferBudgetRemaining: 0,
            currencySymbol: '$',
          },
          players: [],
          staff: [],
          playedMatches: [],
          upcomingFixtures: [],
        },
      } as never,
    });

    assert.match(overBudgetRes.analysisMarkdown, /Transfer Budget Remaining \$0/);
    assert.match(overBudgetRes.analysisMarkdown, /Weekly Wage Budget \$200\.0K\/wk/);
    assert.match(overBudgetRes.analysisMarkdown, /Weekly Wage Headroom -\$15\.0K\/wk/);
    assert.match(overBudgetRes.analysisMarkdown, /Status Healthy/);
    assert.match(overBudgetRes.analysisMarkdown, /Monthly Burn \$120,000\/mo/);
    assert.match(overBudgetRes.analysisMarkdown, /Runway Cashflow Positive/);
    assert.doesNotMatch(overBudgetRes.analysisMarkdown, /\b(NaN|undefined|null)\b/);
    assert.equal(overBudgetRes.accuracyWarnings, undefined);
    assert.equal(
      checkFm27ResponseWarnings(overBudgetRes.analysisMarkdown, { expectedCurrencySymbol: '$' })
        .passed,
      true,
    );

    // 3. Missing decoded.finances and missing financialRunway emit no NaN/undefined/null or invented figures
    const missingFinanceRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KVK Ninove (H)',
      leagueStandingSub: '3rd',
      wageSpend: '£8.66K/wk',
      balance: '-£631K',
      players: squad,
      matches: [],
      userQuery: 'How are our finances looking?',
      hydratedFmSave: {
        financialRunway: null,
        decodedPayload: {
          meta: {
            clubName: 'KVV Zelzate',
            managerName: 'Bobby Dean',
            gameDateDmy: '15/09/2027',
            gameDateIso: '2027-09-15',
            saveName: 'partial.fm',
          },
          players: [],
          staff: [],
          playedMatches: [],
          upcomingFixtures: [],
        },
      } as never,
    });

    assert.doesNotMatch(missingFinanceRes.analysisMarkdown, /Budgets & Wage Headroom:/);
    assert.doesNotMatch(missingFinanceRes.analysisMarkdown, /Cash Runway:/);
    assert.doesNotMatch(missingFinanceRes.analysisMarkdown, /\b(NaN|undefined|null)\b/);
    assert.equal(missingFinanceRes.accuracyWarnings, undefined);

    // 4. Default full_briefing remains compact and omits expanded finance lines
    const fullBriefingRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KVK Ninove (H)',
      leagueStandingSub: '3rd',
      wageSpend: '€18.4K/wk',
      balance: '€245K',
      players: squad,
      matches: [],
      hydratedFmSave: {
        balanceLabel: '€245K',
        financialRunway: {
          currentBalance: 245000,
          monthlyBurnRate: -18500,
          runwayMonths: 13,
          status: 'Warning',
        },
        decodedPayload: {
          meta: {
            clubName: 'KVV Zelzate',
            managerName: 'Bobby Dean',
            gameDateDmy: '15/09/2027',
            gameDateIso: '2027-09-15',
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
    });

    assert.equal(fullBriefingRes.screenDetected, 'Offline DoF & Tactical Briefing');
    assert.doesNotMatch(fullBriefingRes.analysisMarkdown, /Budgets & Wage Headroom:/);
    assert.doesNotMatch(fullBriefingRes.analysisMarkdown, /Cash Runway:/);
  });

  it('R743: renders all four non-corner set-piece categories with visible attributes and clean empty-attribute fallbacks', () => {
    const specialists: PlayerRecord[] = [
      makePlayer({
        id: 'sp-1',
        name: 'Joris Penalty',
        position: 'ST',
        preferredFoot: 'Right',
        attributes: {
          pace: 14,
          acceleration: 14,
          stamina: 14,
          jumpingReach: 14,
          determination: 15,
          passing: 12,
          finishing: 16,
          tackling: 7,
          firstTouch: 14,
          decisions: 14,
          workRate: 13,
          offTheBall: 15,
          penalties: 17,
          composure: 16,
          freeKicks: 11,
          technique: 14,
          crossing: 10,
          corners: 10,
          longThrows: 8,
          strength: 13,
        },
      }),
      makePlayer({
        id: 'sp-2',
        name: 'Milan Deadball',
        position: 'AMC',
        preferredFoot: 'Left',
        leftFoot: 20,
        rightFoot: 9,
        attributes: {
          pace: 13,
          acceleration: 13,
          stamina: 14,
          jumpingReach: 10,
          determination: 14,
          passing: 15,
          finishing: 12,
          tackling: 9,
          firstTouch: 15,
          decisions: 14,
          workRate: 13,
          offTheBall: 13,
          penalties: 13,
          composure: 14,
          freeKicks: 17,
          technique: 16,
          crossing: 16,
          corners: 16,
          longThrows: 7,
          strength: 10,
        },
      }),
      makePlayer({
        id: 'sp-3',
        name: 'Bram Catapult',
        position: 'DR',
        preferredFoot: 'Right',
        attributes: {
          pace: 15,
          acceleration: 15,
          stamina: 16,
          jumpingReach: 16,
          determination: 15,
          passing: 12,
          finishing: 7,
          tackling: 15,
          firstTouch: 12,
          decisions: 13,
          workRate: 15,
          offTheBall: 11,
          penalties: 9,
          composure: 11,
          freeKicks: 10,
          technique: 11,
          crossing: 13,
          corners: 11,
          longThrows: 18,
          strength: 17,
        },
      }),
    ];

    const spRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KVK Ninove (H)',
      leagueStandingSub: '3rd',
      wageSpend: '€18.4K/wk',
      balance: '€245K',
      players: specialists,
      matches: [],
      userQuery: 'Who should take our penalties, free kicks, long throws, and corners?',
    });

    assert.equal(spRes.screenDetected, 'Local Briefing — Set Pieces');
    assert.match(spRes.analysisMarkdown, /Penalty Takers:.*Joris Penalty \(Pen 17, Cmp 16\)/);
    assert.match(
      spRes.analysisMarkdown,
      /Direct Free-Kick Takers:.*Milan Deadball \(FK 17, Tec 16\)/,
    );
    assert.match(
      spRes.analysisMarkdown,
      /Wide Free-Kick Takers:.*Milan Deadball \(FK 17, Cro 16\)/,
    );
    assert.match(spRes.analysisMarkdown, /Long-Throw Takers:.*Bram Catapult \(LTh 18, Str 17\)/);
    assert.doesNotMatch(spRes.analysisMarkdown, /\b(NaN|undefined|null)\b/);
    assert.equal(spRes.accuracyWarnings, undefined);
    assert.equal(
      checkFm27ResponseWarnings(spRes.analysisMarkdown, { expectedCurrencySymbol: '€' }).passed,
      true,
    );

    // Compact full_briefing omits the four non-corner set-piece taker lines
    const fullRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KVK Ninove (H)',
      leagueStandingSub: '3rd',
      wageSpend: '€18.4K/wk',
      balance: '€245K',
      players: specialists,
      matches: [],
    });
    assert.doesNotMatch(fullRes.analysisMarkdown, /Penalty Takers:/);
    assert.doesNotMatch(fullRes.analysisMarkdown, /Direct Free-Kick Takers:/);
    assert.doesNotMatch(fullRes.analysisMarkdown, /Wide Free-Kick Takers:/);
    assert.doesNotMatch(fullRes.analysisMarkdown, /Long-Throw Takers:/);

    // Empty-attribute outfielders fall back cleanly to `--` with zero NaN/undefined/null
    const emptyAttrPlayers: PlayerRecord[] = [
      makePlayer({
        id: 'empty-1',
        name: 'No Attr Outfielder',
        position: 'MC',
        attributes: {},
      }),
    ];
    const emptyAttrRes = buildOfflineTacticalBriefing({
      clubName: 'KVV Zelzate',
      saveDate: '15/09/2027',
      nextFixture: 'KVK Ninove (H)',
      leagueStandingSub: '3rd',
      wageSpend: '€18.4K/wk',
      balance: '€245K',
      players: emptyAttrPlayers,
      matches: [],
      userQuery: 'Who should take our set pieces?',
    });
    assert.match(
      emptyAttrRes.analysisMarkdown,
      /Penalty Takers:.*No Attr Outfielder \(Pen --, Cmp --\)/,
    );
    assert.match(
      emptyAttrRes.analysisMarkdown,
      /Direct Free-Kick Takers:.*No Attr Outfielder \(FK --, Tec --\)/,
    );
    assert.match(
      emptyAttrRes.analysisMarkdown,
      /Wide Free-Kick Takers:.*No Attr Outfielder \(FK --, Cro --\)/,
    );
    assert.match(
      emptyAttrRes.analysisMarkdown,
      /Long-Throw Takers:.*No Attr Outfielder \(LTh --, Str --\)/,
    );
    assert.doesNotMatch(emptyAttrRes.analysisMarkdown, /\b(NaN|undefined|null)\b/);
    assert.equal(emptyAttrRes.accuracyWarnings, undefined);
  });

  it('R831: guards cold-cache single-bucket window plans, bypasses pre-filter on explicit window plan queries, and surfaces season_recap, loan_watch, agreedDeals, and activeTransferOffers', () => {
    // 1) Intent classification & follow-up resolution for season_recap, loan_watch, agreedDeals, activeTransferOffers
    assert.equal(
      classifyOfflineBriefingIntent('Give me our season awards and Player of the Season recap'),
      'season_recap',
    );
    assert.equal(
      classifyOfflineBriefingIntent(
        'How are our loaned-out players doing? Should we recall anyone?',
      ),
      'loan_watch',
    );
    assert.equal(
      classifyOfflineBriefingIntent('What agreed deals or pending bids do we have?'),
      'contracts_and_transfers',
    );
    assert.equal(
      classifyOfflineBriefingIntent('Should we hire a new loan manager?'),
      'staff_review',
    );
    assert.equal(
      resolveOfflineBriefingIntent('Tell me more', [
        {
          id: 't1',
          role: 'assistant',
          screenDetected: 'Local Briefing — Season Recap & Awards',
          inGameDate: '14/03/2027',
          analysisMarkdown: '### KVV Zelzate — Season Recap & Awards',
          immediateClicks: [],
          followUpQuestions: [],
          sourceCitations: [],
          chronicleTitle: 'Season Recap',
          chronicleOutcomeMetric: 'Season Recap',
          eventNumber: 1,
          playerUpdatesApplied: [],
        },
      ]),
      'season_recap',
    );

    // 2) Cold-cache 90-target shortlist: single-position striker query skips partial window plan; explicit window plan bypasses pre-filter
    const squadPositions = ['GK', 'DR', 'DL', 'DC', 'DC', 'DM', 'MC', 'MC', 'AMR', 'AML', 'ST'];
    const squad = squadPositions.map((pos, idx) =>
      makePlayer({
        id: `r831-sq-${idx}`,
        name: `Squad Member ${idx + 1}`,
        position: pos,
        ability: idx < 4 ? 3.5 : 2.5,
        age: 26,
        wagePw: 1500,
      }),
    );
    const targetPositions = ['GK', 'DR', 'DL', 'DC', 'DM', 'MC', 'AMC', 'AMR', 'ST'];
    const targets = Array.from({ length: 90 }, (_, idx) => ({
      uid: 77000 + idx,
      name: `Target ${targetPositions[idx % targetPositions.length]} ${idx + 1}`,
      primaryPosition: targetPositions[idx % targetPositions.length],
      currentClub: `Club ${idx + 1}`,
      age: 22,
      wagePw: 1100,
      estimatedValue: 80_000,
      isFreeAgent: idx % 3 === 0,
      attributes: {
        pace: 14,
        acceleration: 14,
        stamina: 14,
        finishing: 14,
        passing: 14,
        decisions: 14,
        workRate: 14,
        jumpingReach: 13,
        tackling: 13,
      },
    }));

    const richSave = {
      clubName: 'KVV Zelzate',
      saveDateLabel: '14/03/2027',
      balanceLabel: '€1.8M',
      wageComplianceLabel: '€18K/wk / €26K/wk',
      canonicalBalanceNum: 1_800_000,
      clubCountry: 'Belgium',
      clubReputation: 4200,
      loansOut: [
        {
          uid: 91001,
          name: 'Bram Loanee',
          position: 'MC',
          age: 19,
          loanClub: 'KVK Tienen',
          loanEnd: '2027-06-30',
          apps: '2',
          minutes: 110,
          rating: 6.4,
          goals: 0,
          assists: 0,
          wageSharePct: 50,
        },
      ],
      agreedDeals: [
        {
          playerUid: 92001,
          playerName: 'Jonas Future',
          dealType: 'Free Transfer',
          fromClub: 'Lierse',
          weeklyWage: 1400,
          transferDate: '2027-07-01',
        },
      ],
      decodedPayload: {
        meta: {
          clubName: 'KVV Zelzate',
          gameDateIso: '2027-03-14',
          clubCountry: 'Belgium',
          clubReputation: 4200,
        },
        finances: {
          balance: 1_800_000,
          wagePayrollWeekly: 18_000,
          wageBudgetWeekly: 26_000,
          transferBudgetRemaining: 650_000,
        },
        leagueStanding: {
          competitionName: 'Challenger Pro League',
          position: 3,
          totalTeams: 16,
          played: 22,
          points: 41,
          goalDiff: 14,
        },
        recruitmentTargets: targets,
        agreedDeals: [
          {
            playerUid: 92001,
            playerName: 'Jonas Future',
            dealType: 'Free Transfer',
            fromClub: 'Lierse',
            weeklyWage: 1400,
            transferDate: '2027-07-01',
          },
        ],
        activeTransferOffers: [
          {
            direction: 'incoming' as const,
            playerName: 'Squad Member 10',
            otherClubName: 'KVC Westerlo',
            fee: 450_000,
            status: 'Pending',
          },
        ],
      },
    } as unknown as Parameters<typeof buildOfflineTacticalBriefing>[0]['hydratedFmSave'];

    const baseInput = {
      clubName: 'KVV Zelzate',
      saveDate: '14/03/2027',
      nextFixture: 'Lommel SK (H)',
      leagueStandingSub: '#3 · 41 pts',
      wageSpend: '€18K/wk / €26K/wk',
      balance: '€1.8M',
      players: squad,
      matches: [],
      hydratedFmSave: richSave,
    };

    const coldStrikerRes = buildOfflineTacticalBriefing({
      ...baseInput,
      userQuery: 'Show me the best strikers on my shortlist',
    });
    assert.match(coldStrikerRes.analysisMarkdown, /Filtered for \*\*ST\*\*/);
    assert.match(
      coldStrikerRes.analysisMarkdown,
      /Skipped for single-position \*\*ST\*\* shortlist/,
    );
    assert.doesNotMatch(coldStrikerRes.analysisMarkdown, /CB: Unfilled|CM: Unfilled|W: Unfilled/);
    assert.match(coldStrikerRes.analysisMarkdown, /Jonas Future/);
    assert.match(coldStrikerRes.analysisMarkdown, /KVC Westerlo/);

    const explicitPlanRes = buildOfflineTacticalBriefing({
      ...baseInput,
      userQuery: 'Build a full window transfer plan for my shortlist including a striker',
    });
    assert.match(explicitPlanRes.analysisMarkdown, /Window Transfer Plan \(/);
    assert.doesNotMatch(explicitPlanRes.analysisMarkdown, /Skipped for single-position/);

    // 3) contracts_and_transfers surfaces Loan Watch, Agreed Deals, and Active Transfer Offers (plus empty-state when absent)
    const contractsRes = buildOfflineTacticalBriefing({
      ...baseInput,
      userQuery: 'What agreed deals and pending transfer bids do we have?',
    });
    assert.match(contractsRes.analysisMarkdown, /Loan Watch:.*1 out/);
    assert.match(contractsRes.analysisMarkdown, /Jonas Future/);
    assert.match(contractsRes.analysisMarkdown, /KVC Westerlo/);

    const emptyContractsRes = buildOfflineTacticalBriefing({
      ...baseInput,
      hydratedFmSave: undefined,
      userQuery: 'What agreed deals and pending transfer bids do we have?',
    });
    assert.match(emptyContractsRes.analysisMarkdown, /No active loans recorded/);
    assert.match(emptyContractsRes.analysisMarkdown, /Agreed \/ Future Incoming Deals:\*\* None/);
    assert.match(emptyContractsRes.analysisMarkdown, /Active Transfer Offers:\*\* None/);

    // 4) loan_watch intent (populated, empty, and Fast Sync)
    const loanWatchRes = buildOfflineTacticalBriefing({
      ...baseInput,
      userQuery: 'Review our loaned-out players and whether to recall anyone',
    });
    assert.equal(loanWatchRes.screenDetected, 'Local Briefing — Loan Watch');
    assert.match(loanWatchRes.analysisMarkdown, /Bram Loanee/);
    assert.match(loanWatchRes.analysisMarkdown, /KVK Tienen/);

    const emptyLoanWatchRes = buildOfflineTacticalBriefing({
      ...baseInput,
      hydratedFmSave: undefined,
      userQuery: 'Check our loaned-out players',
    });
    assert.match(emptyLoanWatchRes.analysisMarkdown, /No active loaned-out or loaned-in players/);

    // 5) season_recap intent (with precomputed payload + CA/PA scrubbing, and fallback without payload / Fast Sync)
    const precomputedRecapRes = buildOfflineTacticalBriefing({
      ...baseInput,
      userQuery: 'Give me our season awards recap',
      precomputedSeasonRecap: {
        hasData: true,
        headline: '3rd · 22 GP · 41 pts',
        formattedText:
          'SEASON RECAP & AWARDS (3rd · 22 GP · 41 pts):\n- Player of the Season: Squad Member 10 (ST) — 7.45 avg (CA 135 / PA 150)',
      },
    });
    assert.equal(precomputedRecapRes.screenDetected, 'Local Briefing — Season Recap & Awards');
    assert.match(precomputedRecapRes.analysisMarkdown, /Player of the Season: Squad Member 10/);
    assert.doesNotMatch(precomputedRecapRes.analysisMarkdown, /CA 135|PA 150/);

    const fastSyncRecapRes = buildOfflineTacticalBriefing({
      ...baseInput,
      hydratedFmSave: {
        ...richSave,
        fastSync: true,
      } as unknown as Parameters<typeof buildOfflineTacticalBriefing>[0]['hydratedFmSave'],
      userQuery: 'Give me our season recap and awards',
    });
    assert.match(fastSyncRecapRes.analysisMarkdown, /Fast Sync:/);
  });

  it('R864: scopes multi-season Loan Watch and Season Recap fallback to the active season and applies current-turn follow-up precedence for shortlist and playbook', () => {
    // 1) Multi-season save: 38 prior-season matches (2026-27) + 3 current-season matches (2027-28)
    const priorSeasonMatches = Array.from({ length: 38 }, (_, idx) => ({
      id: `r864-prior-${idx + 1}`,
      eventNumber: idx + 1,
      date: `2026-${String(8 + Math.floor(idx / 5)).padStart(2, '0')}-${String(1 + (idx % 25)).padStart(2, '0')}`,
      competition: 'Challenger Pro League',
      opponent: `Prior Rival ${idx + 1}`,
      venue: (idx % 2 === 0 ? 'H' : 'A') as 'H' | 'A',
      result: 'W' as const,
      score: '2-1',
      xGFor: 1.8,
      xGAgainst: 0.9,
      possession: 54,
      shotsFor: '12 (5)',
      shotsAgainst: '7 (3)',
      cccFor: 2,
      cccAgainst: 1,
      passCompletion: 82,
      goalTimeline: '',
      potm: 'Squad Member 1',
      defensiveWatchpoints: '',
      tacticalAudit: '',
    }));
    const currentSeasonMatches = [1, 2, 3].map((idx) => ({
      id: `r864-curr-${idx}`,
      eventNumber: 38 + idx,
      date: `2027-08-${String(10 + idx * 5).padStart(2, '0')}`,
      competition: 'Challenger Pro League',
      opponent: `Current Rival ${idx}`,
      venue: 'H' as const,
      result: 'W' as const,
      score: '2-0',
      xGFor: 2.1,
      xGAgainst: 0.6,
      possession: 57,
      shotsFor: '14 (6)',
      shotsAgainst: '6 (2)',
      cccFor: 3,
      cccAgainst: 0,
      passCompletion: 85,
      goalTimeline: '',
      potm: 'Active Loanee',
      defensiveWatchpoints: '',
      tacticalAudit: '',
    }));

    const activeLoanee = makePlayer({
      id: 'p-loanee-50',
      number: 50,
      name: 'Active Loanee',
      position: 'M (C)',
      minutes: 240,
      apps: '3',
      rating: 7.3,
      onLoan: true,
      wagePw: 2500,
    });

    const multiSeasonInput = {
      clubName: 'KVV Zelzate',
      saveDate: '28/08/2027',
      nextFixture: 'Lommel SK (H)',
      leagueStandingSub: '1st (9 pts)',
      wageSpend: '€18.0K/wk',
      balance: '€1.20M',
      players: [
        activeLoanee,
        ...Array.from({ length: 12 }, (_, i) =>
          makePlayer({ id: `p-r864-${i + 1}`, number: i + 1, name: `Squad Member ${i + 1}` }),
        ),
      ],
      matches: [...priorSeasonMatches, ...currentSeasonMatches],
      hydratedFmSave: null,
    };

    const recapFallback = buildOfflineTacticalBriefing({
      ...multiSeasonInput,
      userQuery: 'Give me our season recap and awards',
    });
    assert.match(recapFallback.analysisMarkdown, /\b3 GP\b/);
    assert.doesNotMatch(recapFallback.analysisMarkdown, /\b41 GP\b/);

    const loanWatchRes = buildOfflineTacticalBriefing({
      ...multiSeasonInput,
      userQuery: 'Check our active loans and loan watch verdicts',
    });
    assert.match(loanWatchRes.analysisMarkdown, /Active Loanee/);
    assert.doesNotMatch(
      loanWatchRes.analysisMarkdown,
      /Cut \/ End Loan|Underused|41 matches/i,
      'Active loanee with 240 mins in 3 current-season matches must not receive a false cut verdict',
    );

    // 2) Shortlist follow-up precedence: attribute re-sort + bidirectional position bucket switch
    const shortlistTargets = [
      {
        uid: 86401,
        name: 'Slow Striker',
        primaryPosition: 'ST (C)',
        positions: ['ST (C)'],
        age: 24,
        nationality: 'Belgium',
        currentClub: 'KVC Westerlo',
        isFreeAgent: false,
        estimatedFee: 200_000,
        wagePw: 1800,
        abilityStars: 4.0,
        potentialStars: 4.5,
        attributes: { finishing: 16, pace: 15, stamina: 10 },
      },
      {
        uid: 86402,
        name: 'Engine Striker',
        primaryPosition: 'ST (C)',
        positions: ['ST (C)'],
        age: 23,
        nationality: 'Belgium',
        currentClub: 'Lommel SK',
        isFreeAgent: false,
        estimatedFee: 200_000,
        wagePw: 1600,
        abilityStars: 3.5,
        potentialStars: 4.0,
        attributes: { finishing: 13, pace: 13, stamina: 18 },
      },
      {
        uid: 86403,
        name: 'Left Back Target',
        primaryPosition: 'D (L)',
        positions: ['D (L)'],
        age: 22,
        nationality: 'Belgium',
        currentClub: 'Deinze',
        isFreeAgent: false,
        estimatedFee: 180_000,
        wagePw: 1400,
        abilityStars: 3.5,
        potentialStars: 4.0,
        attributes: { tackling: 14, pace: 15, stamina: 16 },
      },
    ];
    const shortlistInput = {
      ...multiSeasonInput,
      trackedTargets: shortlistTargets as unknown as Parameters<
        typeof buildOfflineTacticalBriefing
      >[0]['trackedTargets'],
    };

    // 2a) "Show my striker shortlist" -> "Sort by stamina" keeps ST and ranks Engine Striker first
    const sortFollowUp = buildOfflineTacticalBriefing({
      ...shortlistInput,
      userQuery: 'Sort by stamina',
      priorTurnsForHistory: [
        { id: 'u1', role: 'user', userText: 'Show my striker shortlist' },
        {
          id: 'a1',
          role: 'assistant',
          screenDetected: 'Local Briefing — Shortlist & Recruitment',
          analysisMarkdown: '### KVV Zelzate — Shortlist & Recruitment Briefing',
        },
      ],
    });
    assert.equal(sortFollowUp.screenDetected, 'Local Briefing — Shortlist & Recruitment');
    assert.match(sortFollowUp.analysisMarkdown, /Filtered for \*\*ST\*\*/);
    assert.match(sortFollowUp.analysisMarkdown, /Sorted by Requested Attribute:\*\* Stamina/);
    const engineIdx = sortFollowUp.analysisMarkdown.indexOf('Engine Striker');
    const slowIdx = sortFollowUp.analysisMarkdown.indexOf('Slow Striker');
    assert.ok(engineIdx !== -1 && slowIdx !== -1 && engineIdx < slowIdx);
    assert.equal(sortFollowUp.analysisMarkdown.indexOf('Left Back Target'), -1);

    // 2b) "Show my striker shortlist" -> "What about left-backs?" switches bucket to LB
    const lbSwitch = buildOfflineTacticalBriefing({
      ...shortlistInput,
      userQuery: 'What about left-backs?',
      priorTurnsForHistory: [
        { id: 'u1', role: 'user', userText: 'Show my striker shortlist' },
        {
          id: 'a1',
          role: 'assistant',
          screenDetected: 'Local Briefing — Shortlist & Recruitment',
          analysisMarkdown: '### KVV Zelzate — Shortlist & Recruitment Briefing',
        },
      ],
    });
    assert.equal(lbSwitch.screenDetected, 'Local Briefing — Shortlist & Recruitment');
    assert.match(lbSwitch.analysisMarkdown, /Filtered for \*\*LB\*\*/);
    assert.match(lbSwitch.analysisMarkdown, /Left Back Target/);
    assert.equal(lbSwitch.analysisMarkdown.indexOf('Engine Striker'), -1);

    // 2c) Reverse switch: "Show my left-back shortlist" -> "What about strikers?" switches bucket to ST
    const stSwitch = buildOfflineTacticalBriefing({
      ...shortlistInput,
      userQuery: 'What about strikers?',
      priorTurnsForHistory: [
        { id: 'u1', role: 'user', userText: 'Show my left-back shortlist' },
        {
          id: 'a1',
          role: 'assistant',
          screenDetected: 'Local Briefing — Shortlist & Recruitment',
          analysisMarkdown: '### KVV Zelzate — Shortlist & Recruitment Briefing',
        },
      ],
    });
    assert.equal(stSwitch.screenDetected, 'Local Briefing — Shortlist & Recruitment');
    assert.match(stSwitch.analysisMarkdown, /Filtered for \*\*ST\*\*/);
    assert.match(stSwitch.analysisMarkdown, /Engine Striker/);
    assert.equal(stSwitch.analysisMarkdown.indexOf('Left Back Target'), -1);

    // 3) Playbook follow-up precedence searches current turn terms before prior turn text
    const playbookFollowUp = buildOfflineTacticalBriefing({
      ...multiSeasonInput,
      userQuery: 'What about corners?',
      priorTurnsForHistory: [
        { id: 'u1', role: 'user', userText: 'Explain how Dual-Phase IP/OOP tactics work in FM27' },
        {
          id: 'a1',
          role: 'assistant',
          screenDetected: 'Local Briefing — Playbook (tactics)',
          analysisMarkdown: '### Dual-Phase IP/OOP Tactics',
        },
      ],
    });
    assert.ok(playbookFollowUp.analysisMarkdown.length > 0);

    const emptyPlaybookFollowUp = buildOfflineTacticalBriefing({
      clubName: '--',
      saveDate: '--',
      nextFixture: '--',
      leagueStandingSub: '--',
      wageSpend: '--',
      balance: '--',
      players: [],
      matches: [],
      hydratedFmSave: null,
      userQuery: 'What about Squad Cost Ratio?',
      priorTurnsForHistory: [
        { id: 'u1', role: 'user', userText: 'Explain how Dual-Phase IP/OOP tactics work in FM27' },
        {
          id: 'a1',
          role: 'assistant',
          screenDetected: 'Local Briefing — Playbook (tactics)',
          analysisMarkdown: '### Dual-Phase IP/OOP Tactics',
        },
      ],
    });
    assert.match(emptyPlaybookFollowUp.analysisMarkdown, /Squad Cost Ratio|SCR/i);
  });

  it('routes ASCII and accented queries for non-NFD Latin squad names to player_evaluation', () => {
    const nonNfdSquad: PlayerRecord[] = [
      makePlayer({ id: 'p-ode', name: 'Martin Ødegaard', position: 'AM (C)' }),
      makePlayer({ id: 'p-hoj', name: 'Rasmus Højlund', position: 'ST' }),
      makePlayer({ id: 'p-gro', name: 'Pascal Groß', position: 'M (C)' }),
      makePlayer({ id: 'p-sor', name: 'Alexander Sørloth', position: 'ST' }),
      makePlayer({ id: 'p-gud', name: 'Albert Guðmundsson', position: 'AM (C)' }),
      makePlayer({ id: 'p-luk', name: 'Łukasz Skorupski', position: 'GK' }),
      makePlayer({ id: 'p-dur', name: 'Filip Đuričić', position: 'AM (C)' }),
    ];

    const queries = [
      'Evaluate Odegaard',
      'Evaluate Ødegaard',
      'Evaluate Hojlund',
      'Evaluate Højlund',
      'Evaluate Gross',
      'Evaluate Groß',
      'Evaluate Sorloth',
      'Evaluate Sørloth',
      'Evaluate Gudmundsson',
      'Evaluate Guðmundsson',
      'Evaluate Lukasz Skorupski',
      'Evaluate Duricic',
    ];

    for (const query of queries) {
      assert.equal(
        classifyOfflineBriefingIntent(query, null, nonNfdSquad),
        'player_evaluation',
        `Expected classifyOfflineBriefingIntent("${query}") to route to player_evaluation`,
      );
      assert.equal(
        resolveOfflineBriefingIntent(query, undefined, null, nonNfdSquad),
        'player_evaluation',
        `Expected resolveOfflineBriefingIntent("${query}") to route to player_evaluation`,
      );
    }
  });

  it('R913: buildOfflineTacticalBriefingAsync preserves exact sync parity across dynamically loaded intents and honors AbortSignal', async () => {
    const { buildOfflineTacticalBriefingAsync } = await import('./offlineBriefingAsync.ts');
    const squad = [
      makePlayer({ id: 'r913-gk', name: 'Jan Keeper', position: 'GK' }),
      makePlayer({ id: 'r913-dc', name: 'Bram Defender', position: 'D (C)' }),
      makePlayer({ id: 'r913-dm', name: 'Lukas Anchor', position: 'DM' }),
      makePlayer({ id: 'r913-st', name: 'Hugo Striker', position: 'ST' }),
    ];
    const baseInput = {
      clubName: 'Cercle Brugge',
      saveDate: '12/02/2027',
      nextFixture: 'Genk (H)',
      leagueStandingSub: '3rd',
      wageSpend: '€48K/wk',
      balance: '€6.2M',
      players: squad,
      matches: [],
      staff: [
        {
          id: 'st-1',
          name: 'Alex Coach',
          role: 'Assistant Manager',
          age: 42,
          nation: 'BEL',
          club: 'Cercle Brugge',
          wage: '€2.5K/wk',
          wagePw: 2500,
          expires: '30/06/2028',
          attributes: {
            attacking: 15,
            defending: 14,
            fitness: 12,
            goalkeepers: 6,
            mental: 14,
            tactical: 16,
            technical: 15,
            workingWithYoungsters: 13,
            judgingAbility: 14,
            judgingPotential: 14,
            tacticalKnowledge: 15,
            discipline: 13,
            motivating: 15,
            determination: 14,
            physiotherapy: 4,
            sportsScience: 5,
            analysingData: 12,
          },
        },
      ],
      hydratedFmSave: null,
      storage: null,
    };

    const queries = [
      'Who should take our corners and free kicks?',
      'Audit my backroom staff and coaching gaps',
      'How does out of possession pressing work in FM27?',
      'Show my best XI for the next match',
    ];

    for (const userQuery of queries) {
      const syncRes = buildOfflineTacticalBriefing({ ...baseInput, userQuery });
      const asyncRes = await buildOfflineTacticalBriefingAsync({ ...baseInput, userQuery });
      assert.deepEqual(asyncRes, syncRes, `Expected exact async/sync parity for "${userQuery}"`);
    }

    const aborted = new AbortController();
    aborted.abort();
    assert.equal(
      await buildOfflineTacticalBriefingAsync(
        { ...baseInput, userQuery: queries[0] },
        { signal: aborted.signal },
      ),
      null,
    );
  });

  it('R972: offline match prep includes scrubbed Rematch Memory bullets before run-in, and player_evaluation flags loaned-out players with retained wage and loan-monitoring clicks', async () => {
    const { buildOfflineTacticalBriefingAsync } = await import('./offlineBriefingAsync.ts');
    const loanedOutStriker: PlayerRecord = makePlayer({
      id: 'r972-off-lo',
      uid: 88201,
      name: 'Tomas LoanedOut',
      position: 'ST (C)',
      age: 20,
      ability: 3.5,
      potential: 4.5,
      status: 'Youth',
      teamSlot: 1,
      squadUnit: 'U21',
      onLoan: true,
      ownerTeamType: 1,
      teamType: 0,
      wagePw: 8_000,
      loanDetails: {
        parentClub: null,
        parentClubUid: null,
        loanStart: null,
        loanEnd: '30/06/2027',
        loanMonthsLeft: 6,
        parentWagePw: 8_000,
        borrowerWagePw: 5_000,
        wageSharePct: 63,
      },
      expires: '30/06/2030',
      positionRatings: { STC: 20 },
    });
    const activeSquad = [
      makePlayer({ id: 'r972-gk', name: 'Jan Keeper', position: 'GK' }),
      makePlayer({ id: 'r972-dc', name: 'Bram Defender', position: 'D (C)' }),
      makePlayer({ id: 'r972-st', name: 'Hugo Striker', position: 'ST (C)' }),
    ];

    const makeMatchEntry = (overrides: Partial<MatchLogEntry>): MatchLogEntry => ({
      id: 'm-default',
      eventNumber: 1,
      date: '01/12/2026',
      competition: 'League',
      opponent: 'Club 0',
      venue: 'H',
      score: '1-0',
      result: 'W',
      xGFor: 1.2,
      xGAgainst: 0.6,
      possession: 52,
      shotsFor: '10 (4)',
      shotsAgainst: '6 (2)',
      cccFor: 1,
      cccAgainst: 0,
      passCompletion: 84,
      goalTimeline: '',
      potm: '',
      defensiveWatchpoints: '',
      tacticalAudit: '',
      formation: '4-3-3 DM Wide',
      ...overrides,
    });

    const matches: MatchLogEntry[] = [
      makeMatchEntry({
        id: 'm-arsenal-old',
        date: '15/08/2026',
        opponent: 'Atlético Madrid',
        venue: 'A',
        score: '1-2',
        result: 'L',
        xGFor: 1.0,
        xGAgainst: 1.8,
        possession: 45,
        managerNote: 'Press their full-backs | avoid CA: 165 counter',
      }),
      makeMatchEntry({
        id: 'm-arsenal-future',
        date: '20/01/2027',
        opponent: 'Atletico Madrid',
        venue: 'H',
        score: '2-0',
        result: 'W',
        xGFor: 2.0,
        xGAgainst: 0.5,
        possession: 55,
        managerNote: 'Future match note must be excluded',
      }),
      ...Array.from({ length: 6 }, (_, idx) =>
        makeMatchEntry({
          id: `m-other-${idx}`,
          eventNumber: idx + 3,
          date: `0${idx + 1}/12/2026`,
          opponent: `Club ${idx}`,
        }),
      ),
    ];

    const prepInput = {
      clubName: 'KVV Zelzate',
      managerName: 'Bobby Dean',
      saveDate: '15/01/2027',
      nextFixture: 'Atletico Madrid (H)',
      leagueStandingSub: '2nd',
      wageSpend: '€48K/wk',
      balance: '€6.2M',
      currencySymbol: '€' as const,
      players: [...activeSquad, loanedOutStriker],
      matches,
      hydratedFmSave: {
        currencySymbol: '€',
        saveDateLabel: '15/01/2027',
        fastSync: true,
        decodedPayload: {
          meta: {
            clubName: 'KVV Zelzate',
            managerName: 'Bobby Dean',
            gameDateDmy: '15/01/2027',
            currency: 'EUR',
            currencySymbol: '€',
          },
          upcomingFixtures: [
            {
              dateIso: '2027-01-20',
              dateDmy: '20/01/2027',
              opponent: 'Atletico Madrid',
              competition: 'Champions League',
              venue: 'H',
            },
          ],
        },
      } as never,
      storage: null,
    };

    const prepBriefing = await buildOfflineTacticalBriefingAsync({
      ...prepInput,
      userQuery: 'How should we prepare for our next fixture and opponent run-in?',
    });
    assert.ok(prepBriefing);
    const rematchIdx = prepBriefing.analysisMarkdown.indexOf('Rematch Memory');
    const runInIdx = prepBriefing.analysisMarkdown.indexOf('Fixture Run-In (1 upcoming)');
    assert.ok(rematchIdx > -1, 'Expected Rematch Memory section in offline match prep');
    assert.ok(runInIdx > rematchIdx, 'Expected Rematch Memory before Fixture Run-In list');
    assert.match(prepBriefing.analysisMarkdown, /Press their full-backs \/ avoid/);
    assert.equal(prepBriefing.analysisMarkdown.includes('CA: 165'), false);
    assert.equal(
      prepBriefing.analysisMarkdown.includes('Future match note must be excluded'),
      false,
    );

    const evalBriefing = await buildOfflineTacticalBriefingAsync({
      ...prepInput,
      userQuery: 'Evaluate Tomas LoanedOut',
    });
    assert.ok(evalBriefing);
    assert.match(
      evalBriefing.analysisMarkdown,
      /Contract Status:\*\* Loaned Out · Retained Club Wage €3\.00K\/wk/,
    );
    assert.match(evalBriefing.analysisMarkdown, /Status: Loaned Out/);
    assert.match(evalBriefing.analysisMarkdown, /Transfer Audit Verdict:\*\* \*\*Hold\*\*/);
    assert.ok(
      evalBriefing.immediateClicks.some((c) =>
        c.includes('Development Centre -> Loans -> Monitor'),
      ),
      `Expected loan-monitoring click target, got: ${evalBriefing.immediateClicks.join(' | ')}`,
    );
    assert.equal(
      evalBriefing.immediateClicks.some((c) => c.includes('Individual Training Focus')),
      false,
    );
  });
});
