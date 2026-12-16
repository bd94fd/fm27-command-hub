import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOfflineTacticalBriefing,
  classifyOfflineBriefingIntent,
} from './offlineBriefingEngine.ts';
import { checkFm27ResponseWarnings } from './fm27AccuracyCheck.ts';
import { PlayerRecord } from '../types/fm27.ts';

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
    assert.ok(
      res.sourceCitations.some((c) =>
        /^(Developer Primary|Reproducible Test|Community Benchmark) · .+ \(verified 27\.\d+\.\d+\)$/.test(
          c,
        ),
      ),
      `Expected tier-and-build citation, got: ${JSON.stringify(res.sourceCitations)}`,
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
});
