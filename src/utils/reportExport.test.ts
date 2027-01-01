import test from 'node:test';
import assert from 'node:assert/strict';
import { MatchLogEntry, PlayerRecord, StaffRecord } from '../types/fm27';
import { ClubFinancesPanelData } from './clubFinances';
import {
  REPORT_KINDS,
  SHARE_TOKEN_MAX_LENGTH,
  buildFilteredSquadCsv,
  buildPrintableReportHtml,
  buildReportCardModel,
  buildReportCardSvg,
  buildReportCsv,
  buildReportFileName,
  buildReportRows,
  buildShareSummary,
  buildShortlistCsv,
  buildShortlistCsvRows,
  buildSluggedCsvFileName,
  csvCell,
  decodeShareSummary,
  describeShareSummary,
  encodeShareSummary,
  toCsv,
  type ReportContext,
} from './reportExport';

const makePlayer = (
  over: Partial<PlayerRecord> & { id: string; name: string; position: string },
): PlayerRecord =>
  ({
    number: 1,
    apps: '12 (3)',
    minutes: 1043,
    rating: 7.12,
    goals: 4,
    xG: 3.4,
    xGPer90: 0.3,
    assists: 2,
    xA: 1.8,
    xAPer90: 0.15,
    drbPer90: 1.2,
    prPassesPer90: 4.1,
    hdrPct: 52,
    intPer90: 2.1,
    tckPct: 61,
    personality: 'Balanced',
    age: 24,
    ability: 3.5,
    potential: 4.2,
    wagePw: 625,
    expires: '30/06/2029',
    contractExpiryMonths: 20,
    nation: 'Belgium',
    status: 'Starter',
    squadUnit: 'First Team',
    attributes: {},
    ...over,
  }) as unknown as PlayerRecord;

const players: PlayerRecord[] = [
  makePlayer({ id: 'p1', name: 'René Vanden Borre', position: 'GK', rating: 6.9, wagePw: 432 }),
  makePlayer({
    id: 'p2',
    name: 'Nathan Kaninda',
    position: 'AMR',
    rating: 7.42,
    expires: '11/02/2028',
    contractExpiryMonths: 6,
  }),
  makePlayer({
    id: 'p3',
    name: 'Test Striker, Junior',
    position: 'ST',
    rating: null,
    wagePw: 1200,
    expires: '--',
    contractExpiryMonths: undefined,
  }),
];

const staff: StaffRecord[] = [
  {
    id: 's1',
    name: 'Bram De Coninck',
    role: 'Manager',
    age: 51,
    nation: 'Belgium',
    club: 'KVV Zelzate',
    wagePw: 2500,
    expires: '30/06/2027',
    attributes: {},
  } as unknown as StaffRecord,
];

const matches: MatchLogEntry[] = [
  {
    id: 'm1',
    eventNumber: 1,
    date: '11/08/2027',
    competition: 'League',
    opponent: 'KRC Gent',
    venue: 'H',
    result: 'W',
    score: '2-1',
    xGFor: 1.84,
    xGAgainst: 0.92,
    possession: 56,
    shotsFor: '12 (5)',
    shotsAgainst: '8 (3)',
    cccFor: 3,
    cccAgainst: 1,
    passCompletion: 81,
    goalTimeline: '12, 67',
    potm: 'Nathan Kaninda',
  } as unknown as MatchLogEntry,
];

const finances: ClubFinancesPanelData = {
  currencySymbol: '£',
  cash: {
    balanceLabel: '-£631K',
    balanceAmount: -631_000,
    isInDebt: true,
    monthlyNetAmount: -120_000,
    monthlyBurnRate: 120_000,
    monthlyNetLabel: '-£120K/mo',
    averageMonthlyNetAmount: -45_000,
    averageMonthlyNetLabel: '-£45K/mo',
    runwayStatus: 'Critical',
    runwayMonths: 0,
    runwayLabel: 'overdrawn',
    runwayWarning: null,
  },
  cashflowLedger: {
    monthCount: 0,
    hasDetailedBreakdown: false,
    latest: null,
    months: [],
    totalNet: null,
    totalNetLabel: '--',
    averageMonthlyNet: null,
    averageMonthlyNetLabel: '--',
    ordinaryMonthsAvgNet: null,
    ordinaryMonthsAvgNetLabel: '--',
    lumpSumMonths: [],
    analystSummaryLine: null,
  },
  payroll: {
    clubPayrollLabel: '£8.66K/wk',
    wagePayrollWeekly: 8660,
    wageBudgetLabel: '£10,203/wk',
    wageBudgetWeekly: 10_203,
    wageComplianceLabel: '£976/wk over cap',
    wageHeadroomLabel: '-£976/wk',
    wageHeadroomWeekly: -976,
    wageSeverity: 'over',
    staffPayrollLabel: '£10.6K/wk',
    staffPayrollWeekly: 10_600,
    staffMissingWageCount: 0,
    squadWageSubtotalLabel: '£8.09K/wk',
    squadWageMissingCount: 0,
    combinedKnownWeeklyPayroll: 19_260,
    combinedKnownWeeklyPayrollLabel: '£19,260/wk',
  },
  sponsorships: [
    {
      name: 'Hoofdsponsor',
      type: 'Main',
      annualValueLabel: '£250K',
      start: '01/07/2026',
      expires: '30/06/2028',
      datesReordered: false,
    },
  ],
};

const context: ReportContext = {
  clubName: 'KVV Zelzate',
  saveDate: '11/08/2027',
  players,
  staff,
  matches,
  finances,
  generatedAt: new Date('2026-11-26T12:00:00Z'),
};

test('CSV cells are quoted only when they need to be', () => {
  assert.equal(csvCell('KVV Zelzate'), 'KVV Zelzate');
  assert.equal(csvCell(42), '42');
  assert.equal(csvCell(null), '');
  assert.equal(csvCell('Striker, Junior'), '"Striker, Junior"');
  assert.equal(csvCell('He said "go"'), '"He said ""go"""');
  assert.equal(csvCell('line\nbreak'), '"line\nbreak"');
});

test('csvCell neutralizes formula prefixes in strings while preserving signed numbers', () => {
  assert.equal(csvCell('=1+1'), "'=1+1");
  assert.equal(csvCell('+1+1'), "'+1+1");
  assert.equal(csvCell('-1+1'), "'-1+1");
  assert.equal(csvCell('@SUM(1,1)'), '"\'@SUM(1,1)"');
  assert.equal(csvCell('\t=1+1'), '"\'\t=1+1"');
  assert.equal(csvCell('\r=1+1'), '"\'\r=1+1"');
  assert.equal(csvCell(' =1+1'), "' =1+1");
  assert.equal(csvCell('  +CMD()'), "'  +CMD()");
  assert.equal(csvCell(' \tfoo'), '"\' \tfoo"');
  assert.equal(csvCell(' \rOpponent'), '"\' \rOpponent"');
  assert.equal(csvCell('\n+1+1'), '"\'\n+1+1"');
  assert.equal(
    csvCell('=HYPERLINK("http://example.test","go")'),
    '"\'=HYPERLINK(""http://example.test"",""go"")"',
  );
  assert.equal(csvCell('-5'), "'-5");
  assert.equal(csvCell(-5), '-5');
  assert.equal(csvCell(-12.5), '-12.5');
});

test('buildReportCsv neutralizes untrusted formula prefixes in squad player names', () => {
  const hostileNames = ['=1+1', '+1+1', '-1+1', '@SUM(1+1)', '\t=1+1', '\r=1+1', ' =1+1'];
  for (const name of hostileNames) {
    const reportCsv = buildReportCsv('squad', {
      clubName: 'Test Club',
      saveDate: '2026-12-14',
      players: [makePlayer({ id: 'hostile', name, position: 'ST' })],
    });
    const dataRow = reportCsv.replace(/^\uFEFF/, '').split('\r\n')[1];
    assert.ok(dataRow, `expected data row for ${JSON.stringify(name)}`);
    const firstComma = dataRow.indexOf(',');
    const nameFieldStart = dataRow.slice(firstComma + 1);
    const unquotedStart = nameFieldStart.startsWith('"') ? nameFieldStart.slice(1) : nameFieldStart;
    assert.ok(
      unquotedStart.startsWith("'"),
      `expected neutralized cell for ${JSON.stringify(name)}, got ${JSON.stringify(nameFieldStart)}`,
    );
  }
});

test('buildReportCsv neutralizes formula injection in player, staff, match, and sponsor names', () => {
  const hostilePlayers: PlayerRecord[] = [
    makePlayer({ id: 'hp1', name: '=HYPERLINK("http://evil.example","Click")', position: 'ST' }),
    makePlayer({ id: 'hp2', name: '+1+1', position: 'MC', rating: 7.5 }),
  ];
  const hostileStaff: StaffRecord[] = [
    {
      ...staff[0],
      id: 'hs1',
      name: '-Coach Evil',
      role: '@Manager',
    } as unknown as StaffRecord,
  ];
  const hostileMatches: MatchLogEntry[] = [
    {
      ...matches[0],
      id: 'hm1',
      competition: '\tCup',
      opponent: '\rRival FC',
      potm: '  =IMPORTXML("http://evil.example","//a")',
    } as unknown as MatchLogEntry,
  ];
  const hostileFinances: ClubFinancesPanelData = {
    ...finances,
    sponsorships: [
      {
        name: '=SponsorCo',
        type: 'Main',
        annualValueLabel: '£250K',
        start: '01/07/2026',
        expires: '30/06/2028',
        datesReordered: false,
      },
      {
        name: '+PlusSponsor',
        type: 'Kit',
        annualValueLabel: '£100K',
        start: '01/07/2026',
        expires: '30/06/2028',
        datesReordered: false,
      },
      {
        name: '-MinusSponsor',
        type: 'Sleeve',
        annualValueLabel: '£50K',
        start: '01/07/2026',
        expires: '30/06/2028',
        datesReordered: false,
      },
      {
        name: '@AtSponsor',
        type: 'Stadium',
        annualValueLabel: '£75K',
        start: '01/07/2026',
        expires: '30/06/2028',
        datesReordered: false,
      },
      {
        name: '\tTabSponsor',
        type: 'Training',
        annualValueLabel: '£25K',
        start: '01/07/2026',
        expires: '30/06/2028',
        datesReordered: false,
      },
      {
        name: '\rCrSponsor',
        type: 'Partner',
        annualValueLabel: '£10K',
        start: '01/07/2026',
        expires: '30/06/2028',
        datesReordered: false,
      },
    ],
  };

  const hostileContext: ReportContext = {
    ...context,
    players: hostilePlayers,
    staff: hostileStaff,
    matches: hostileMatches,
    finances: hostileFinances,
  };

  const squadCsv = buildReportCsv('squad', hostileContext);
  assert.ok(squadCsv.includes('"\'=HYPERLINK(""http://evil.example"",""Click"")"'));
  assert.ok(squadCsv.includes(",'+1+1,"));
  assert.ok(squadCsv.includes(',7.50,'));

  const staffCsv = buildReportCsv('staff', hostileContext);
  assert.ok(staffCsv.includes("'-Coach Evil,'@Manager,"));

  const matchesCsv = buildReportCsv('matches', hostileContext);
  assert.ok(matchesCsv.includes('"\'\tCup"'));
  assert.ok(matchesCsv.includes('"\'\rRival FC"'));
  assert.ok(matchesCsv.includes('"\'  =IMPORTXML(""http://evil.example"",""//a"")"'));

  const financesCsv = buildReportCsv('finances', hostileContext);
  assert.ok(financesCsv.includes("Sponsorship,'=SponsorCo,"));
  assert.ok(financesCsv.includes("Sponsorship,'+PlusSponsor,"));
  assert.ok(financesCsv.includes("Sponsorship,'-MinusSponsor,"));
  assert.ok(financesCsv.includes("Sponsorship,'@AtSponsor,"));
  assert.ok(financesCsv.includes('Sponsorship,"\'\tTabSponsor",'));
  assert.ok(financesCsv.includes('Sponsorship,"\'\rCrSponsor",'));
});

test('CSV exports neutralize formula-prefixed player, staff, match, and sponsor names', () => {
  const hostileContext: ReportContext = {
    clubName: 'KVV Zelzate',
    saveDate: '11/08/2027',
    players: [makePlayer({ id: 'h1', name: '=HYPERLINK("http://evil","Click")', position: 'ST' })],
    staff: [
      {
        ...staff[0],
        name: '+1+1 Coach',
      },
    ],
    matches: [
      {
        ...matches[0],
        opponent: '-2+3 United',
        potm: '@SUM(A1)',
      },
    ],
    finances: {
      ...finances,
      sponsorships: [
        {
          ...finances.sponsorships[0],
          name: '\t=Sponsor',
        },
        {
          ...finances.sponsorships[0],
          name: '\r=Backer',
        },
      ],
    },
  };

  const squadCsv = buildReportCsv('squad', hostileContext);
  assert.ok(squadCsv.includes(`"'=HYPERLINK(""http://evil"",""Click"")"`));

  const staffCsv = buildReportCsv('staff', hostileContext);
  assert.ok(staffCsv.includes("'+1+1 Coach"));

  const matchesCsv = buildReportCsv('matches', hostileContext);
  assert.ok(matchesCsv.includes("'-2+3 United"));
  assert.ok(matchesCsv.includes("'@SUM(A1)"));

  const financesCsv = buildReportCsv('finances', hostileContext);
  assert.ok(financesCsv.includes(`"'\t=Sponsor"`));
  assert.ok(financesCsv.includes(`"'\r=Backer"`));
});

test('toCsv uses CRLF line endings and one row per line', () => {
  const csv = toCsv([
    ['a', 'b'],
    [1, 2],
  ]);
  assert.equal(csv, 'a,b\r\n1,2');
});

test('every report kind produces a header row and one row per record', () => {
  const expectedRows: Record<string, number> = {
    squad: players.length + 1,
    staff: staff.length + 1,
    matches: matches.length + 1,
    contracts: 4,
    finances: 10 + 1 + 1,
    tactics: 1,
    shortlist: 1,
    season_recap: 1,
    save_chronicle: 1,
  };
  for (const kind of REPORT_KINDS) {
    const rows = buildReportRows(kind, context);
    assert.equal(rows.length, expectedRows[kind], `${kind} row count`);
    assert.ok(rows[0].length >= 3, `${kind} header has columns`);
  }
});

test('the squad CSV carries a BOM, the shirt number and a quoted comma name', () => {
  const csv = buildReportCsv('squad', context);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.match(csv, /\r\n/);
  assert.match(csv, /"Test Striker, Junior"/);
  assert.match(csv, /Nathan Kaninda,AMR,24,First Team,Starter,12 \(3\),1043,7\.42/);
});

test('the shirt number is left blank when the save has no real kit number', () => {
  const withNumbers = [
    makePlayer({ id: 'a', name: 'Real Nine', position: 'ST', number: 9 }),
    makePlayer({ id: 'b', name: 'No Number', position: 'MC', number: 0 }),
    makePlayer({ id: 'c', name: 'Outfield One', position: 'DC', number: 1 }),
  ];
  const rows = buildReportRows('squad', { clubName: 'X', saveDate: '', players: withNumbers });
  const byName = Object.fromEntries(rows.slice(1).map((row) => [String(row[1]), row[0]]));
  assert.equal(byName['Real Nine'], 9);
  assert.equal(byName['No Number'], '');
  assert.equal(byName['Outfield One'], '');
});

test('a missing rating or contract length is left blank, never zero', () => {
  const rows = buildReportRows('squad', context);
  const header = rows[0];
  const ratingIndex = header.indexOf('Avg rating');
  const monthsIndex = header.indexOf('Months left');
  const striker = rows.find((row) => String(row[1]).startsWith('Test Striker'));
  assert.ok(striker);
  assert.equal(striker![ratingIndex], '');
  assert.equal(striker![monthsIndex], '');
});

test('a wage the save does not have is blank, matching the app dash', () => {
  const squad = [makePlayer({ id: 'y', name: 'Youth Keeper', position: 'GK', wagePw: 0 })];
  const rows = buildReportRows('squad', { clubName: 'X', saveDate: '', players: squad });
  const wageIndex = rows[0].indexOf('Wage/wk');
  assert.equal(rows[1][wageIndex], '');
  const contracts = buildReportRows('contracts', { clubName: 'X', saveDate: '', players: squad });
  const contractWageIndex = contracts[0].indexOf('Wage/wk');
  assert.equal(contracts[1][contractWageIndex], '');
});

test('the contracts CSV sorts the soonest expiry first and mixes players and staff', () => {
  const rows = buildReportRows('contracts', context);
  assert.deepEqual(rows[0], [
    'Type',
    'Name',
    'Position or role',
    'Wage/wk',
    'Contract expires',
    'Time left',
  ]);
  assert.equal(rows[1][1], 'Nathan Kaninda');
  assert.equal(rows[1][5], '6 months');
  assert.ok(rows.some((row) => row[0] === 'Staff' && row[1] === 'Bram De Coninck'));
});

test('the finances CSV lists cash, payroll and sponsorship lines', () => {
  const rows = buildReportRows('finances', context);
  const lines = rows.slice(1).map((row) => `${row[0]}:${row[1]}:${row[2]}`);
  assert.ok(lines.includes('Cash:Balance:-£631K'));
  assert.ok(lines.includes('Cash:Runway:overdrawn'));
  assert.ok(lines.includes('Payroll:Wage bill:£8.66K/wk'));
  assert.ok(lines.includes('Sponsorship:Hoofdsponsor:£250K until 2028-06-30'));
});

test('a report with no finances still exports a header', () => {
  const rows = buildReportRows('finances', { clubName: 'X', saveDate: '', players: [] });
  assert.deepEqual(rows, [['Section', 'Line', 'Value']]);
});

test('file names are filesystem safe', () => {
  const name = buildReportFileName('squad', { ...context, clubName: 'KVV Zelzate / First' }, 'csv');
  assert.equal(name, 'fm27-KVV-Zelzate-First-11-08-2027-squad.csv');
});

test('the report card summarises the save', () => {
  const model = buildReportCardModel(context);
  assert.equal(model.clubName, 'KVV Zelzate');
  assert.equal(model.saveDate, '11/08/2027');
  const byLabel = Object.fromEntries(model.headline.map((stat) => [stat.label, stat.value]));
  assert.equal(byLabel['Squad'], '3');
  assert.equal(byLabel['Staff'], '1');
  assert.equal(byLabel['Wage bill'], '£8.66K/wk');
  assert.equal(byLabel['Runway'], 'overdrawn');
  assert.equal(byLabel['Expiring in 12 months'], '1');
  assert.equal(model.topPlayers[0].name, 'Nathan Kaninda');
  assert.equal(model.topPlayers[0].rating, '7.42');
});

test('the report card SVG escapes XML and never emits raw markup', () => {
  const model = buildReportCardModel({ ...context, clubName: 'A & B <script>' });
  const svg = buildReportCardSvg(model);
  assert.ok(svg.startsWith('<svg'));
  assert.ok(svg.endsWith('</svg>'));
  assert.match(svg, /A &amp; B &lt;script&gt;/);
  assert.doesNotMatch(svg, /<script>/);
  assert.match(svg, /width="1080"/);
});

test('the printable HTML carries the stats and every data row', () => {
  const model = buildReportCardModel(context);
  const report = buildPrintableReportHtml(model, buildReportRows('squad', context));
  assert.match(report.title, /KVV Zelzate/);
  assert.match(report.html, /@page \{ size: A4 portrait/);
  assert.match(report.html, /Wage bill/);
  assert.match(report.html, /<td>Nathan Kaninda<\/td>/);
  assert.match(report.html, /<td>Test Striker, Junior<\/td>/);
});

test('the printable HTML escapes a name that looks like markup', () => {
  const hostile = makePlayer({ id: 'x', name: '<img src=x onerror=alert(1)>', position: 'GK' });
  const model = buildReportCardModel({ ...context, players: [hostile] });
  const report = buildPrintableReportHtml(
    model,
    buildReportRows('squad', { ...context, players: [hostile] }),
  );
  assert.doesNotMatch(report.html, /<img src=x/);
  assert.match(report.html, /&lt;img src=x onerror=alert\(1\)&gt;/);
});

test('a share summary round-trips through the token', () => {
  const summary = buildShareSummary(context);
  const token = encodeShareSummary(summary);
  assert.ok(token);
  assert.match(token!, /^[A-Za-z0-9_-]+$/);
  const decoded = decodeShareSummary(token);
  assert.deepEqual(decoded, summary);
});

test('the share token stays small and holds no per-player wages or contracts', () => {
  const token = encodeShareSummary(buildShareSummary(context))!;
  assert.ok(token.length < 700, `token was ${token.length} characters`);
  const decoded = decodeShareSummary(token)!;
  const json = JSON.stringify(decoded);
  assert.doesNotMatch(json, /wagePw|expires|contractExpiry|625/);
  assert.equal(decoded.top.length, 2, 'only rated players are listed');
});

test('a mangled or hostile share token is rejected rather than thrown', () => {
  assert.equal(decodeShareSummary(null), null);
  assert.equal(decodeShareSummary(''), null);
  assert.equal(decodeShareSummary('not base64 !!'), null);
  assert.equal(decodeShareSummary('a'.repeat(SHARE_TOKEN_MAX_LENGTH + 1)), null);
  assert.equal(decodeShareSummary('eyJ2IjoyfQ'), null, 'wrong version');
  const noClub = encodeShareSummary({ ...buildShareSummary(context), club: '' });
  assert.equal(decodeShareSummary(noClub), null);
});

test('decoding clamps absurd values instead of trusting them', () => {
  const token = encodeShareSummary({
    ...buildShareSummary(context),
    squad: 99_999,
    staff: -5,
    top: [
      { n: 'y'.repeat(200), p: 'GK', r: '9' },
      ...Array.from({ length: 11 }, () => ({ n: 'short', p: 'GK', r: '9' })),
    ],
  })!;
  const decoded = decodeShareSummary(token)!;
  assert.equal(decoded.squad, 999);
  assert.equal(decoded.staff, 0);
  assert.equal(decoded.top.length, 10);
  assert.equal(decoded.top[0].n.length, 40);
});

test('the description says what the link shows and what it leaves out', () => {
  const lines = describeShareSummary(buildShareSummary(context));
  const text = lines.join(' ');
  assert.match(text, /KVV Zelzate/);
  assert.match(text, /3 players, 1 staff/);
  assert.match(text, /no player list/i);
});

test('no report builder mutates the save it reads', () => {
  const snapshot = JSON.stringify({ players, staff, matches, finances });
  for (const kind of REPORT_KINDS) {
    buildReportRows(kind, context);
    buildReportCsv(kind, context);
    buildReportCardModel(context, kind);
  }
  buildReportCardModel(context);
  buildShareSummary(context);
  assert.equal(JSON.stringify({ players, staff, matches, finances }), snapshot);
});

test('buildReportCardModel and SVG reflect every selected report kind (R56)', () => {
  for (const kind of REPORT_KINDS) {
    const model = buildReportCardModel(context, kind);
    const svg = buildReportCardSvg(model);
    assert.match(model.title.toLowerCase(), new RegExp(kind.replace(/_/g, ' ')));
    assert.ok(svg.includes(model.title.toUpperCase()), `SVG should include ${model.title}`);
    assert.equal(model.headline.length, 8, `${kind} card should have 8 headline tiles`);
    const pngName = buildReportFileName(kind, context, 'png');
    assert.ok(
      pngName.endsWith(`-${kind}.png`),
      `${kind} PNG filename should end with -${kind}.png`,
    );
  }
});

test('tactics report exports active formation, Rest-Defence score, and 11 IP/OOP slots in CSV, SVG, and print HTML (R219)', () => {
  const tacticSlots = Array.from({ length: 11 }, (_, idx) => ({
    slotId: `S${idx + 1}`,
    label: idx === 0 ? 'GK' : idx === 10 ? 'ST' : `P${idx + 1}`,
    playerName: idx === 0 ? '=EVIL(1)' : `Player ${idx + 1}`,
    position: idx === 0 ? 'GK' : 'MC',
    ipRole: idx === 0 ? 'Goalkeeper' : 'Channel Forward',
    oopRole: idx === 0 ? 'Goalkeeper' : 'Pressing Forward',
    ipFitPct: 84,
    oopFitPct: 80,
    combinedFitPct: 82,
    isNaturalPosition: true,
    abilityStars: 3.5,
  }));

  const tacticsContext: ReportContext = {
    ...context,
    tactics: {
      formation: '4-3-3 DM Wide',
      presetName: 'Home',
      mentality: 'Positive',
      restDefenseStructure: '3-2 Box',
      restDefenseScore: 86,
      avgFitPct: 82,
      slots: tacticSlots,
    },
  };

  const rows = buildReportRows('tactics', tacticsContext);
  assert.equal(rows.length, 12);
  const headers = rows[0].map(String);
  assert.ok(headers.includes('IP Role'));
  assert.ok(headers.includes('OOP Role'));
  assert.equal(headers.includes('CA'), false);
  assert.equal(headers.includes('PA'), false);

  const csv = buildReportCsv('tactics', tacticsContext);
  assert.ok(
    csv.includes("'=EVIL(1)"),
    'CSV should neutralize formula prefix in tactics player names',
  );
  assert.ok(csv.includes('Channel Forward'));
  assert.ok(csv.includes('Pressing Forward'));

  const model = buildReportCardModel(tacticsContext, 'tactics');
  assert.equal(model.headline[0].value, '4-3-3 DM Wide');
  assert.equal(model.headline[2].value, '86/100');
  assert.equal(model.tacticSlots?.length, 11);

  const svg = buildReportCardSvg(model);
  assert.ok(svg.includes('width="1080" height="1350"'));
  assert.ok(svg.includes('4-3-3 DM Wide'));
  assert.ok(svg.includes('86/100'));
  assert.ok(svg.includes('STARTING XI · IP / OOP ROLES'));

  const printable = buildPrintableReportHtml(model, rows);
  assert.ok(printable.html.includes('4-3-3 DM Wide'));
  assert.ok(printable.html.includes('Pressing Forward'));
});

test('buildShortlistCsv sanitizes formula prefixes, quotes RFC 4180 cells, and never exposes raw CA/PA (R222)', () => {
  const csv = buildShortlistCsv([
    {
      name: '=HYPERLINK("http://evil.test","Click")',
      position: 'MC',
      age: 22,
      nationality: 'Belgium',
      currentClub: 'Club, Inc.',
      tierLabel: 'Direct XI Upgrade',
      bestIpRole: 'Deep-Lying Playmaker',
      ipRoleFitPct: 84.4,
      personality: '+Resolute',
      feeLabel: '£250K',
      expectedWagePw: 1200,
      contractLabel: '18m left',
      headline: '-Immediate upgrade',
    },
    {
      name: '@Free Agent',
      position: 'ST',
      age: null,
      nationality: 'England',
      currentClub: 'Unattached',
      tierLabel: 'Fills Gap Now',
      bestIpRole: 'Poacher',
      ipRoleFitPct: null,
      personality: 'Balanced',
      feeLabel: 'Free',
      expectedWagePw: 0,
      contractLabel: 'Free Agent',
      headline: 'Depth option',
    },
  ]);

  assert.ok(csv.startsWith('\uFEFF'), 'Shortlist CSV must carry UTF-8 BOM');
  const lines = csv.replace(/^\uFEFF/, '').split('\r\n');
  assert.equal(lines.length, 3);
  const headerLower = lines[0].toLowerCase();
  assert.doesNotMatch(headerLower, /\bca\b|\bpa\b|current ability|potential ability/);

  // Formula prefixes neutralized and RFC 4180 quoting preserved
  assert.ok(lines[1].includes(`"'=HYPERLINK(""http://evil.test"",""Click"")"`));
  assert.ok(lines[1].includes('"Club, Inc."'));
  assert.ok(lines[1].includes(',84%,'));
  assert.ok(lines[1].includes("'+Resolute"));
  assert.ok(lines[1].includes("'-Immediate upgrade"));
  assert.ok(lines[2].startsWith("'@Free Agent,"));

  // Missing or 0 wage and null role fit are left blank
  const rows = buildShortlistCsvRows([
    {
      name: 'Blank Row',
      position: 'GK',
      age: null,
      nationality: '',
      currentClub: '',
      tierLabel: 'Custom Shortlist',
      bestIpRole: '',
      ipRoleFitPct: null,
      personality: '',
      feeLabel: '',
      expectedWagePw: 0,
      contractLabel: '',
      headline: '',
    },
  ]);
  const roleFitIdx = rows[0].indexOf('Role Fit %');
  const wageIdx = rows[0].indexOf('Wage/wk');
  assert.equal(rows[1][roleFitIdx], '');
  assert.equal(rows[1][wageIdx], '');
});

test('buildFilteredSquadCsv exports only the passed filtered subset with BOM and zero raw CA/PA', () => {
  const subset = [players[1]];
  const csv = buildFilteredSquadCsv(subset);
  assert.ok(csv.startsWith('\uFEFF'));
  const lines = csv.replace(/^\uFEFF/, '').split('\r\n');
  assert.equal(lines.length, 2);
  assert.ok(lines[1].includes('Nathan Kaninda'));
  assert.equal(csv.includes('René Vanden Borre'), false);
  assert.doesNotMatch(lines[0].toLowerCase(), /\bca\b|\bpa\b/);
});

test('buildSluggedCsvFileName produces safe slugged filenames', () => {
  assert.equal(
    buildSluggedCsvFileName('fm27-shortlist', 'Winter Targets / U21!'),
    'fm27-shortlist-winter-targets-u21.csv',
  );
  assert.equal(buildSluggedCsvFileName('fm27-squad'), 'fm27-squad.csv');
  assert.equal(buildSluggedCsvFileName('!!!', ''), 'fm27-export.csv');
});

test('R638: Demo Mode exports include demo filename marker and sample-club notices while real saves stay unchanged', () => {
  const realContext: ReportContext = {
    clubName: 'KVV Zelzate',
    saveDate: '11/08/2027',
    players,
    staff,
    matches,
    finances,
    generatedAt: new Date('2026-12-20T12:00:00Z'),
  };
  const demoContext: ReportContext = {
    ...realContext,
    clubName: 'FC Northbridge',
    saveDate: '14 Nov 2026',
    isDemoMode: true,
  };

  assert.equal(
    buildReportFileName('squad', realContext, 'png'),
    'fm27-KVV-Zelzate-11-08-2027-squad.png',
  );
  assert.equal(
    buildReportFileName('squad', demoContext, 'png'),
    'fm27-demo-FC-Northbridge-14-Nov-2026-squad.png',
  );
  assert.equal(
    buildReportFileName('squad', demoContext, 'csv'),
    'fm27-demo-FC-Northbridge-14-Nov-2026-squad.csv',
  );

  const realModel = buildReportCardModel(realContext, 'squad');
  assert.equal(realModel.isDemoMode, undefined);
  assert.equal(realModel.footer, 'Made with FM27 Command Hub. Figures come from your save file.');
  const realSvg = buildReportCardSvg(realModel);
  assert.doesNotMatch(realSvg, /DEMO SAMPLE CLUB|Demo Mode/);
  const realPrint = buildPrintableReportHtml(realModel, buildReportRows('squad', realContext));
  assert.doesNotMatch(realPrint.html, /demo-notice|Demo Mode/);

  const demoModel = buildReportCardModel(demoContext, 'squad');
  assert.equal(demoModel.isDemoMode, true);
  assert.match(demoModel.footer, /Demo Mode sample club data/);
  assert.doesNotMatch(demoModel.footer, /Figures come from your save file/);

  const demoSvg = buildReportCardSvg(demoModel);
  assert.match(demoSvg, /FM27 COMMAND HUB · DEMO SAMPLE CLUB · SQUAD REPORT/);
  assert.match(demoSvg, /14 Nov 2026 · Demo Mode \(sample club\)/);
  assert.match(demoSvg, /Demo Mode sample club data/);
  assert.doesNotMatch(demoSvg, /Figures come from your save file/);

  const demoPrint = buildPrintableReportHtml(demoModel, buildReportRows('squad', demoContext));
  assert.match(demoPrint.html, /class="demo-notice"/);
  assert.match(demoPrint.html, /Demo Mode · Sample club data/);
  assert.match(demoPrint.html, /Demo Mode sample club data/);
  assert.doesNotMatch(demoPrint.html, /Figures come from your save file/);
});

test('R686: reportExport uses club weekly wage shares and excludes incoming loanees, trialists, and 0-month unknown expiries from club contract counts and rows', () => {
  const zeroShareLoanee = makePlayer({
    id: 'r686-loan-zero',
    name: 'Zero Share Loanee',
    position: 'MC',
    onLoan: true,
    wagePw: 18_000,
    expires: '30/06/2029',
    contractExpiryMonths: 4,
    loanDetails: {
      parentClub: 'Parent FC',
      parentClubUid: 1001,
      loanStart: '01/07/2027',
      loanEnd: '31/12/2027',
      loanMonthsLeft: 4,
      parentWagePw: 18_000,
      borrowerWagePw: 0,
      wageSharePct: 0,
    },
  });
  const partialShareLoanee = makePlayer({
    id: 'r686-loan-partial',
    name: 'Partial Share Loanee',
    position: 'AMR',
    onLoan: true,
    wagePw: 10_000,
    expires: '30/06/2029',
    contractExpiryMonths: 5,
    loanDetails: {
      parentClub: 'Parent FC',
      parentClubUid: 1002,
      loanStart: '01/07/2027',
      loanEnd: '31/01/2028',
      loanMonthsLeft: 5,
      parentWagePw: 10_000,
      borrowerWagePw: 2_200,
      wageSharePct: 22,
    },
  });
  const trialist = makePlayer({
    id: 'r686-trial',
    name: 'Trialist Midfielder',
    position: 'DM',
    onTrial: true,
    wagePw: 900,
    expires: '30/09/2027',
    contractExpiryMonths: 1,
  });
  const unknownExpiryPermanent = makePlayer({
    id: 'r686-unknown',
    name: 'Unknown Expiry Defender',
    position: 'DC',
    wagePw: 1_500,
    expires: '--',
    contractExpiryMonths: 0,
  });

  const nonExpiringContext: ReportContext = {
    clubName: 'KVV Zelzate',
    saveDate: '11/08/2027',
    players: [zeroShareLoanee, partialShareLoanee, trialist, unknownExpiryPermanent],
    staff,
  };

  // Report card reports 0 expiring club contracts when only loanees, trialists, and unknown-expiry sentinels exist
  const contractsCard = buildReportCardModel(nonExpiringContext, 'contracts');
  const contractsStats = Object.fromEntries(contractsCard.headline.map((h) => [h.label, h.value]));
  assert.equal(contractsStats['Expiring <= 12m'], '0');
  assert.equal(contractsStats['Expiring <= 6m'], '0');

  const defaultCard = buildReportCardModel(nonExpiringContext);
  const defaultStats = Object.fromEntries(defaultCard.headline.map((h) => [h.label, h.value]));
  assert.equal(defaultStats['Expiring in 12 months'], '0');

  // Contract CSV excludes incoming loanees, trialists, and unknown-expiry sentinels while preserving staff rows
  const contractRows = buildReportRows('contracts', nonExpiringContext);
  assert.equal(contractRows.filter((row) => row[0] === 'Player').length, 0);
  assert.equal(contractRows.filter((row) => row[0] === 'Staff').length, 1);

  // Squad CSV uses club wage share (blank for £0-share loanee & trialist, 2200 for partial-share) and omits 0-month unknown expiry
  const squadRows = buildReportRows('squad', nonExpiringContext);
  const header = squadRows[0];
  const wageIdx = header.indexOf('Wage/wk');
  const monthsIdx = header.indexOf('Months left');
  const byName = Object.fromEntries(squadRows.slice(1).map((row) => [String(row[1]), row]));

  assert.equal(byName['Zero Share Loanee'][wageIdx], '');
  assert.equal(byName['Zero Share Loanee'][monthsIdx], '4');
  assert.equal(byName['Partial Share Loanee'][wageIdx], 2_200);
  assert.equal(byName['Partial Share Loanee'][monthsIdx], '5');
  assert.equal(byName['Trialist Midfielder'][wageIdx], '');
  assert.equal(byName['Trialist Midfielder'][monthsIdx], '');
  assert.equal(byName['Unknown Expiry Defender'][wageIdx], 1_500);
  assert.equal(byName['Unknown Expiry Defender'][monthsIdx], '');
});

test('R866: Fast Sync stamps partial-save disclaimers onto PNG, printable HTML, and filenames, replaces empty 0-0-0 match summaries with pending labels, and keeps CSV RFC 4180 compliant', () => {
  const fullSyncContext: ReportContext = {
    clubName: 'KVV Zelzate',
    saveDate: '15/08/2026',
    players,
    staff,
    matches: [],
    finances,
    generatedAt: new Date('2026-12-27T12:00:00Z'),
  };
  const fastSyncEmptyMatchesContext: ReportContext = {
    ...fullSyncContext,
    isFastSync: true,
  };
  const fastSyncWithMatchesContext: ReportContext = {
    ...fullSyncContext,
    matches,
    isFastSync: true,
  };

  // Filenames tag Fast Sync clearly without altering Full Sync
  assert.equal(
    buildReportFileName('matches', fullSyncContext, 'csv'),
    'fm27-KVV-Zelzate-15-08-2026-matches.csv',
  );
  assert.equal(
    buildReportFileName('matches', fastSyncEmptyMatchesContext, 'csv'),
    'fm27-fast-sync-KVV-Zelzate-15-08-2026-matches.csv',
  );
  assert.equal(
    buildReportFileName('squad', fastSyncEmptyMatchesContext, 'png'),
    'fm27-fast-sync-KVV-Zelzate-15-08-2026-squad.png',
  );

  // Full Sync with empty matches preserves baseline 0-0-0 behavior and omits Fast Sync notices
  const fullSyncModel = buildReportCardModel(fullSyncContext, 'matches');
  assert.equal(fullSyncModel.isFastSync, undefined);
  const fullSyncStats = Object.fromEntries(fullSyncModel.headline.map((h) => [h.label, h.value]));
  assert.equal(fullSyncStats['Matches'], '0');
  assert.equal(fullSyncStats['Record (W-D-L)'], '0-0-0');
  assert.equal(fullSyncStats['Shots for'], '0');
  assert.equal(fullSyncStats['Shots against'], '0');
  const fullSyncSvg = buildReportCardSvg(fullSyncModel);
  assert.doesNotMatch(fullSyncSvg, /FAST SYNC|Fast Sync/);
  const fullSyncPrint = buildPrintableReportHtml(
    fullSyncModel,
    buildReportRows('matches', fullSyncContext),
  );
  assert.doesNotMatch(fullSyncPrint.html, /fast-sync-notice|Fast Sync/);

  // Fast Sync with empty matches replaces 0-0-0 / 0 shots with pending labels and stamps SVG + HTML
  const fastSyncMatchesModel = buildReportCardModel(fastSyncEmptyMatchesContext, 'matches');
  assert.equal(fastSyncMatchesModel.isFastSync, true);
  assert.match(fastSyncMatchesModel.footer, /Fast Sync partial save/);
  const fastSyncStats = Object.fromEntries(
    fastSyncMatchesModel.headline.map((h) => [h.label, h.value]),
  );
  assert.equal(fastSyncStats['Matches'], 'Pending Full Sync');
  assert.equal(fastSyncStats['Record (W-D-L)'], 'Pending Full Sync');
  assert.equal(fastSyncStats['Total xG for'], '--');
  assert.equal(fastSyncStats['Total xG against'], '--');
  assert.equal(fastSyncStats['Shots for'], '--');
  assert.equal(fastSyncStats['Shots against'], '--');

  const fastSyncSvg = buildReportCardSvg(fastSyncMatchesModel);
  assert.match(fastSyncSvg, /FM27 COMMAND HUB · FAST SYNC · MATCHES REPORT/);
  assert.match(fastSyncSvg, /15\/08\/2026 · Fast Sync \(partial save\)/);
  assert.match(fastSyncSvg, /Pending Full Sync/);
  assert.doesNotMatch(fastSyncSvg, />0-0-0</);

  const fastSyncPrint = buildPrintableReportHtml(
    fastSyncMatchesModel,
    buildReportRows('matches', fastSyncEmptyMatchesContext),
  );
  assert.match(fastSyncPrint.html, /class="fast-sync-notice"/);
  assert.match(fastSyncPrint.html, /Fast Sync · Partial save data/);
  assert.match(fastSyncPrint.html, /Pending Full Sync/);

  // Fast Sync with populated matches preserves real match figures while still stamping disclaimer
  const fastSyncPopulatedModel = buildReportCardModel(fastSyncWithMatchesContext, 'matches');
  const populatedStats = Object.fromEntries(
    fastSyncPopulatedModel.headline.map((h) => [h.label, h.value]),
  );
  assert.equal(populatedStats['Matches'], String(matches.length));
  assert.notEqual(populatedStats['Record (W-D-L)'], 'Pending Full Sync');

  // Squad PNG/HTML under Fast Sync also carries Fast Sync disclaimer, and CSV stays RFC 4180 compliant
  const fastSyncSquadModel = buildReportCardModel(fastSyncEmptyMatchesContext, 'squad');
  assert.match(buildReportCardSvg(fastSyncSquadModel), /FAST SYNC · SQUAD REPORT/);
  const formulaPlayer = makePlayer({
    id: 'p-formula',
    name: '=CMD("calc"), "Quoted"',
    position: 'ST',
  });
  const csv = buildReportCsv('squad', {
    ...fastSyncEmptyMatchesContext,
    players: [formulaPlayer],
  });
  assert.ok(csv.startsWith('\uFEFF'));
  assert.match(csv, /"'=CMD\(""calc""\), ""Quoted"""/);
});
