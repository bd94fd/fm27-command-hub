# FM27 data parity contract map

Date: 26 November 2026
Roadmap: R04
Status: complete for the current core surfaces

The UI and the Analyst must answer the same question with the same number. This map is the contract between them: each important value has one decoder source, one hydrator or shared selector, and one UI and Analyst consumer.

Read it before changing a decoder field, a hydrator, a selector, or a prompt block. If a row cannot be filled on both sides, the value is either deliberately UI-only or a gap. Both are recorded below.

```mermaid
flowchart LR
  U["useFmFileIngest.ts<br/>the drop: read, route, cache check"] --> A
  U --> I["imageCompression.ts<br/>screenshot shrink"]
  A[".fm save"] --> B["public/fm-save-mapper.py<br/>_build_current_payload()"]
  B --> C["DecodedFmSavePayload"]
  C --> D["hydrateAppFromDecodedFmSave()<br/>fmSaveHydrator.ts"]
  D --> D1["buildAvailabilityIndex()<br/>hydrateAvailability.ts"]
  D --> D0["mergeSquadWithSave()<br/>hydratePlayerMerge.ts"]
  D --> D3["buildMatchLog()<br/>hydrateMatchLog.ts"]
  D --> D4["buildFinanceSnapshot()<br/>hydrateFinances.ts"]
  D --> D5["hydrateStaff()<br/>hydrateStaff.ts"]
  D --> D6["buildExecutiveLabels()<br/>hydrateExecutiveLabels.ts"]
  D --> D2["buildAnalystSaveContext()<br/>hydrateAnalystContext.ts"]
  D --> E["PlayerRecord / StaffRecord<br/>MatchLogEntry / HydratedSaveState"]
  E --> K["restorePersistedCampaign() / campaignFromBackup()<br/>campaignState.ts, held by useCampaignState.ts"]
  K --> F
  E --> J["diffSaveHistoryPoints() / buildDeepJourneyReport()<br/>saveJourneyReport.ts"]
  J --> F
  E --> G["buildLiveTacticalAnalystContext()"]
  H["Shared selectors<br/>staffRatings, clubFinances,<br/>squadViewHelpers, matchScopeHelpers,<br/>metaScoreEngine, transferAudit, ..."] --> F
  H --> G
```

The hydrated state reaches the UI through one owner: `useCampaignState` holds the squad, matches, staff, recruitment lists, header labels and the decoded save together, so a restore, a backup import and a reset all replace the same bundle. `campaignState.ts` decides, per field, whether a stored snapshot or a backup file may replace it.

## How to read the table

- **Decoder** is the key in the payload returned by `_build_current_payload()` in `public/fm-save-mapper.py`. Raw CA/PA and hidden personality values are scrubbed before the payload leaves the decoder.
- **Hydrator / selector** is the TypeScript field or shared function that turns decoded data into the app value. A selector named here must be imported by both sides, not reimplemented in the prompt.
- **UI** is the component that shows the value to the user.
- **Analyst** is the block in `buildLiveTacticalAnalystContext()` that carries the value. `Import prompt` means the value appears only in `hydratedFmSave.analystPromptContext`, which `hydrateAppFromDecodedFmSave()` now assembles through `buildAnalystSaveContext()` in `hydrateAnalystContext.ts`.
- **Status** is one of:
  - `Shared selector`: the same function is imported by the UI and the Analyst.
  - `Shared state`: the Analyst reads the hydrated field or label built by the same selector as the UI.
  - `UI only`: deliberately not sent to the live Analyst; the reason is recorded.
  - `Import prompt`: present only in the first-sync prompt, not the live context.
  - `Gap`: a known mismatch, with an owner.

## The contract

| # | Group | Value | Decoder | Hydrator / selector | UI | Analyst | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Save | In-game date | `meta.gameDateDmy`, `meta.gameDateIso` | `HydratedSaveState.saveDateLabel` | Hub header, Staff, Matches | `club_snapshot` | Shared state |
| 2 | Save | Club name | `meta.clubName` | `decoded.meta.clubName` | Hub header, Transfers, Staff | `club_snapshot` | Shared state |
| 3 | Save | Manager name | `meta.managerName`, `governance.managerContract.managerName` | `decoded.meta.managerName`, `ClubGovernanceState.managerContract` | Hub header, Club Governance | `club_snapshot`, `governance_promises` | Shared state |
| 4 | Save | FM build and patch compatibility | `meta.build`, `meta.patchCompatibility` | `decoded.meta.patchCompatibility` | Patch banner, Live FM Save Proof | `club_snapshot` does not carry the build | Gap: R11 |
| 5 | Save | Save file name and size | `meta.saveName`, `meta.fileName`, `meta.fileSizeMb` | `decoded.meta` | Upload and Live FM Save Proof | Import prompt header | Import prompt |
| 6 | Save | Squad pool counts | `players[]`, `players[].teamSlot` | `countSquadPool`, `describeSquadPool` | Hub header, Squad header | `club_snapshot` | Shared selector |
| 7 | Save | League position, record, points | `leagueStanding.*`, `playedMatches[]` | `computeCompetitiveSummary`, `leagueRecordLabel`, `leagueStandingLabel` | Hub KPI, Squad header | `club_snapshot` | Shared selector |
| 8 | Save | Next fixture and opponent | `upcomingFixtures[]`, `leagueStanding.nextOpponentStanding` | `nextFixtureLabel`, `decoded.leagueStanding.nextOpponentStanding` | Hub header | `club_snapshot` | Shared state |
| 9 | Save | League table | `leagueStanding.rows`, `leagueStanding.top5` | `decoded.leagueStanding` | Hub | `club_snapshot` | Shared state |
| 10 | Save | Competition registration rules | `competitionRules.*` | `hydratedFmSave.competitionRules` | Transfers | `club_snapshot` | Shared state |
| 11 | Save | Division wage and attribute benchmarks | `divisionBenchmarks.*` | `hydratedFmSave.divisionBenchmarks` | Transfers | `club_snapshot` | Shared state |
| 12 | Save | Job Centre vacancies | `jobVacancies[]` | `normalizeJobVacancy` | Staff | `club_snapshot` | Shared selector |
| 13 | Save | Club facilities | `facilities.*` | `decoded.facilities` | Live FM Save Proof | Import prompt | Import prompt |
| 14 | Squad | Player UID, name, shirt number | `players[].uid`, `name`, `shirtNumber` | `PlayerRecord` | Squad, Player detail | `squad_profiles` | Shared state |
| 15 | Squad | Position, secondary positions, IP/OOP roles | `players[].position`, `primaryPosition`, `secondaryPositions` | `inferFm27Roles`, `PlayerRecord.position` | Squad, Player detail | `squad_profiles` | Shared state |
| 16 | Squad | Position familiarity (PosFam) | `players[].positionRatings` | `formatCompactPositionRatings` | Squad, Player detail | `squad_profiles` | Shared selector |
| 17 | Squad | Age and nationality | `players[].age`, `nation` | `formatAge`, `formatNation` | Squad, Player detail | Age in `squad_profiles`; nationality is UI-only | Shared selector for age; UI only for nation |
| 18 | Squad | Ability and potential stars | `players[].abilityStars`, `potentialStars`; raw `ca`/`pa` are scrubbed | `getPlayerStars` in the hydrator | Squad, Player detail | `squad_profiles` | Shared state |
| 19 | Squad | Weekly wage | `players[].wagePw` | `formatWeeklyWage` | Squad, Player detail, Staff cards | `squad_profiles` | Shared selector |
| 20 | Squad | Contract expiry | `players[].expires`, `contractExpiryMonths` | `formatContractExpiry`, `formatShortContractExpiry` | Squad, Player detail | `squad_profiles` | Shared selector |
| 21 | Squad | Contract clauses, bonuses and promised playing time | `players[].contractDetails` (`releaseClauses`, `otherClauses`, `bonuses.assistBonus`, `optionalExtensionYears`) | `resolveSquadStatusFromPlayingTime`; `partitionContractClausesAndBonuses`; `formatContractClauseSummary`; `getPlaybookContractNotes` | Player detail (`ContractTab`) | `squad_profiles` + import prompt `contractClauseBlock` | Shared selector |
| 22 | Squad | Market value | `players[].marketValue`, `marketValueState` | `PlayerRecord.marketValue`, `marketValueState` | Player detail, Transfers | Transfer audit and shortlist blocks | Shared state |
| 23 | Squad | Apps, minutes, average rating | `players[].apps`, `minutes`, `rating` | `hasPlayerMatchStats` | Squad, Player detail | `squad_profiles` | Shared selector |
| 24 | Squad | Goals, xG, assists, xA, per-90 rates | `players[].goals`, `xG`, `xGPer90`, `assists`, `xA`, `xAPer90` | `PlayerRecord` fields | Squad, Player detail | `squad_profiles` | Shared state |
| 25 | Squad | Defensive and possession per-90 rates | `players[].drbPer90`, `prPassesPer90`, `hdrPct`, `intPer90`, `tckPct` | `PlayerRecord` fields | Player detail, Knowledge Base | Not in the live squad profile | UI only: context budget |
| 26 | Squad | Attributes | `players[].attributes` | `PlayerRecord.attributes` | Player detail, Knowledge Base | `squad_profiles` compact P/S/J/Pa/F/T/D/W line | Shared state: Analyst gets the decision attributes only |
| 27 | Squad | Condition and sharpness | `players[].condition`, `sharpness` | `clampConditionSharpness` | Squad, Player detail | `squad_profiles` condition tag | Shared state |
| 28 | Squad | Preferred foot and height | `players[].preferredFoot`, `leftFoot`, `rightFoot`, `heightCm` | `inferPreferredFoot` | Player detail | Not in the live squad profile | UI only: context budget |
| 29 | Squad | Personality and morale | `players[].personalityLabel`, `morale`, `hiddenPersonality` (scrubbed) | `inferPersonalityLabel` | Player detail, Knowledge Base | Recruitment character labels only; squad personality is UI-only | UI only |
| 30 | Squad | Squad status | `players[].contractDetails.promisedPlayingTime` | `resolveSquadStatusFromPlayingTime` | Squad, Player detail | `squad_profiles` standing | Shared state |
| 31 | Squad | Squad unit, loan and trial flags | `players[].teamSlot`, `onLoan`, `onTrial` (both free-agent & contracted trialists; trialists emit `wagePw=0` and scrub parent-club clauses/expiry — BUG-011/012) | `resolveSquadUnit`, `PlayerRecord.onLoan`, `PlayerRecord.onTrial`, `classifySquadTier` | Squad (`TRIAL` / `On Trial` badge), Player detail, Transfers | `squad_profiles` unit/`TRIAL`/`[ON TRIAL]` tags; excluded from permanent depth and expiry centre | Shared state |
| 32 | Squad | Traits and scout badges | `players[].traits`, `scoutBadges` (derived from `p.attributes` reliability fields in mapper, zero raw hidden numbers — R102) | `resolveScoutBadges` | Player detail | `squad_profiles` B/T tags | Shared state |
| 33 | Squad | Last-5 form and season history | `playerMatchStats`, `playerSeasonHistory` | `calculateLast5Form`, `PlayerRecord.last5Form` | Squad, Player detail | `squad_profiles` L5 tag | Shared state |
| 34 | Squad | Injuries | `activeInjuries[]` | `isPlayerActivelyInjured`; `PlayerRecord.status` | Squad, Player detail | `club_snapshot`, `squad_profiles` INJ tag | Shared state |
| 35 | Squad | Suspensions | `activeSuspensions[]` | `bansByUid`; `PlayerRecord.activeSuspensions` | Squad, Player detail | `club_snapshot`, `squad_profiles` BAN tag | Shared state |
| 36 | Squad | Best Fit % and role suitability | Derived from attributes and `positionRatings` | `analyzePlayerCard` | Player detail, Squad cards | `squad_profiles` BF tag | Shared selector |
| 37 | Squad | Meta current and potential score | Derived from player attributes | `evaluatePlayerMetaScore` | Meta badge, Player detail | `ai_research` | Shared selector |
| 38 | Squad | Transfer verdict and action plan | Derived from squad, wages, contracts, benchmarks | `buildSquadTransferAudit` | Squad, Transfers | `transfers_action_plan`, `transfers_depth` | Shared selector |
| 39 | Staff | Staff identity, role, age, nationality | `staff[].uid`, `name`, `role`, `age`, `nation` | `StaffRecord` | Staff directory, Staff detail | `backroom_staff` | Shared state |
| 40 | Staff | Secondary job | `staff[].secondaryJob` | `StaffRecord.secondaryJob` | Staff card and detail | `backroom_staff` | Shared state |
| 41 | Staff | Weekly wage | `staff[].wagePw` | `StaffRecord.wagePw` | Staff card and detail | `backroom_staff` payroll | Shared state |
| 42 | Staff | Contract expiry | `staff[].expires` | `isStaffContractExpiringSoon`, `formatContractExpiry` | Staff KPI and cards | `backroom_staff` expiring list | Shared selector |
| 43 | Staff | Department and headline rating | `staff[].attributes` | `getStaffHeadlineDisplay`, `classifyStaffDepartment` | Staff cards and detail | `backroom_staff` department ratings | Shared selector |
| 44 | Staff | Unified training and department matrix | `staff[].attributes`, `staff[].role` | `buildUnifiedStaffMatrix` | Staff Training & Dept Matrix tab | `backroom_staff` department leads | Shared selector |
| 45 | Staff | Weekly staff payroll | `staff[].wagePw` | `computeWeeklyStaffPayroll`, `formatWeeklyStaffPayroll` | Staff KPI strip, Hub Finances | `backroom_staff` | Shared selector |
| 46 | Staff | Preferred Job Affinity ratings | `staff[].jobRatings` | `formatStaffJobRatings`, `PREFERRED_JOB_AFFINITY_CAPTION` | Staff detail modal only | `backroom_staff` one-line summary | Shared selector; UI shows all 14 roles, Analyst gets a summary |
| 47 | Staff | Staff attributes | `staff[].attributes` | `StaffRecord.attributes` | Staff detail modal | Not sent raw | UI only: Analyst gets ratings, not the attribute table |
| 48 | Staff | Board and executive classification | `staff[].role` | `resolveStaffJobEligibility`, `classifyStaffDepartment` | Staff detail | Department ratings | Shared selector |
| 49 | Staff | Average staff rating | `staff[].attributes` | `computeStaffKpiSummary` | Staff KPI strip | Not quoted by the Analyst | UI only: no duplicate average in the prompt |
| 50 | Finances | Bank balance | `finances.balance`, `monthlyFinances[].balance`, `meta.balance` | `resolveCanonicalBalanceNum` | Hub Finances | `club_snapshot` | Shared state |
| 51 | Finances | Latest monthly net | `monthlyFinances[].netCashflow` | `buildClubFinancesPanel` | Hub Finances | `club_snapshot` runway and net | Shared state |
| 52 | Finances | Financial runway | `monthlyFinances[]` | `calculateFinancialRunway` | Hub Finances | `club_snapshot` runway | Shared state |
| 53 | Finances | Player Wage Bill (canonical) | `finances.wagePayrollWeekly` | `buildFinancesPanelFromSave` (which calls `buildClubFinancesPanel`), `resolveCanonicalClubFinances`, `formatWageComplianceSummary`, `wageComplianceLabel` | Hub Finances, Transfers | `club_snapshot` | Shared state |
| 54 | Finances | Player wage budget and headroom | `finances.wageBudgetWeekly` | `classifyWageCompliance`, `formatWageComplianceSummary` | Hub Finances, Transfers | `club_snapshot` | Shared state |
| 55 | Finances | Squad wage subtotal | `players[].wagePw` | `computeSquadWageSubtotal` | Hub Finances, Journey Report | `journey_report` | Shared selector |
| 56 | Finances | Sponsorship deals | `sponsorships[].name`, `type`, `annualValue`, `expires`, `dates_reordered` | `filterUsableSponsorshipDeals`, `buildSponsorshipPanelRows` | Hub Finances | `club_snapshot` sponsorship summary | Shared selector |
| 57 | Finances | Transfer budget remaining | `finances.transferBudgetRemaining` | `resolveCanonicalClubFinances.transferBudgetRemaining` | Transfers | `recruitment` budget verdicts | Shared state |
| 58 | Finances | Scouting budget | `meta.scoutingBudget`, `meta.scoutingBudgetRemaining` | `formatScoutingBudgetLabel` (`buildFinancesPanelFromSave`) | Hub Finances | `club_snapshot` | Shared selector |
| 59 | Matches | Result, scoreline, AET & cup shootout note | `playedMatches[].result`, `score`, `wentToExtraTime` (from `playerMatchStats` `>= 100` mins) | `MatchLogEntry`, `formatMatchScoreBadgeLabel`, `getCupOutcomeNote`, `formatAnalystMatchOutcomeSuffix` | Matches | `recent_matches`, import prompt | Shared selector |
| 60 | Matches | Competition and season scope | `playedMatches[].competition`, `dateIso`, `dateDmy` | `classifyMatchEntryBucket`, `classifyMatchCompetitionBucket`, `deriveFootballSeasonLabel` | Matches filters and KPI scope | `recent_matches` | Shared selector |
| 61 | Matches | xG for and against | `playedMatches[].xGFor`, `xGAgainst` | `MatchLogEntry` | Matches | `recent_matches` | Shared state |
| 62 | Matches | Possession, shots, CCC, pass completion | `playedMatches[].possession`, `shotsFor`, `shotsAgainst`, `cccFor`, `cccAgainst`, `passCompletion` | `formatCompactMatchStatsSummary` (`MatchLogEntry`) | Matches (`MatchLogCard`) | `recent_matches` (R103) | Shared selector |
| 63 | Matches | PPG, win rate, points | Derived from scoped matches | `summarizeMatchesByScope`, `computeCompetitiveSummary` | Matches KPI | `club_snapshot` record | Shared selector |
| 64 | Matches | Momentum and season chronicle | Derived from matches | `buildMatchMomentumSummary`, `buildSeasonChronicle` | Matches | Not sent | UI only: context budget |
| 65 | Matches | Post-match debrief | Derived from a match | `buildDeterministicPostMatchDebrief` | Matches | Not sent | UI only: Analyst writes its own debrief |
| 66 | Recruitment | Target identity, position, age | `recruitmentTargets[].uid`, `name`, `primaryPosition`, `age` | `RecruitmentTarget` | Transfers | `recruitment` | Shared state |
| 67 | Recruitment | Current club, contract, free or loan | `recruitmentTargets[].currentClub`, `expires`, `contractExpiryMonths`, `isFreeAgent`, `isLoanCandidate` | `RecruitmentTarget` | Transfers | `recruitment` | Shared state |
| 68 | Recruitment | Transfer value and wage demand | `recruitmentTargets[].transferValue`, `currentWagePw`, `demandedWageEur` | `RecruitmentTarget` | Transfers | `recruitment` | Shared state |
| 69 | Recruitment | Target attributes and position ratings | `recruitmentTargets[].attributes`, `positionRatings` | `RecruitmentTarget`, `formatShortlistTargetAttributes`, `buildShortlistAnalystBlock` | Transfers | `recruitment` (`P/S/J/Pa/F/T/D/W` + requested attributes; promoted to `P0` on shortlist turns/follow-ups — BUG-010) | Shared state |
| 70 | Recruitment | Personality, badges, traits | `recruitmentTargets[].personality`, `scoutBadges`, `traits` | `RecruitmentTarget` | Transfers | `recruitment` | Shared state |
| 71 | Recruitment | Fit % and budget verdict | Derived from target, squad, benchmarks | `evaluateInGameShortlist` | Transfers | `recruitment` | Shared selector |
| 72 | Recruitment | Shortlist origin and count | `recruitmentTargets[]`, `shortlistOrigin` | `RecruitmentTarget`, `evaluateInGameShortlist` | Transfers | `recruitment` | Shared state |
| 73 | Tactics | Formation, slots, IP/OOP roles | `tactics[]`, `selections` | `TacticSlotAssignment`, `buildLastMatchTacticBlueprint` | Tactics, Pitch Builder | `last_tactic`, `war_room_xi` | Shared state |
| 74 | Tactics | Team instructions | `tactics[].teamInstructions` | `TacticTeamInstructions` | Tactics | `last_tactic` | Shared state |
| 75 | Tactics | Last-match blueprint | `tactics[]`, `playedMatches[]` | `buildLastMatchTacticBlueprint` | Last Match Tactic card | `last_tactic` | Shared selector |
| 76 | Tactics | War Room and full-fit XI | Derived from squad, roles, fitness | `solveBestXi` | Tactics, Pitch Builder | `war_room_xi`, `full_fit_xi` | Shared selector |
| 77 | Tactics | Set-piece specialist rankings | Derived from attributes | `buildDynamicSetPieceRoutines` | Set Pieces | `set_pieces` | Shared selector |
| 78 | Tactics | Squad planner depth | `squadPlanner[]` | `resolveSquadPlannerSlotMeta` | Squad planner charts | `squad_planner` | Shared selector |
| 79 | Tactics | Training plan | `training`, `selections` | `buildDecodedTrainingSummary` (`src/utils/trainingPlanner.ts`) | Live FM Save Proof & Set Pieces / Training | `training_schedule` (R103) | Shared selector |
| 80 | Tactics | Mentoring groups | `mentoring[]` | `decoded.mentoring` | Live FM Save Proof count | Import prompt | Import prompt |
| 81 | Tactics | Pitch builder overrides | UI state, not decoded | `CustomSlotOverride` | Pitch Builder | `war_room_xi` override block | Shared state |
| 82 | Governance | Manager contract and job security | `governance.managerContract.*` | `buildClubGovernanceState` | Club Governance | `governance_promises` | Shared selector |
| 83 | Governance | Board confidence | `governance.boardConfidence.*` | `buildClubGovernanceState` | Club Governance | `governance_promises` | Shared selector |
| 84 | Governance | Supporter confidence | `governance.supporterConfidence.*` | `buildClubGovernanceState` | Club Governance | `governance_promises` | Shared selector |
| 85 | Governance | Board objectives | `governance.boardObjectives[]` | `buildClubGovernanceState` | Club Governance | `governance_promises` | Shared selector |
| 86 | Governance | Club promises | `governance.clubPromises[]` | `buildClubGovernanceState` | Club Governance | `governance_promises` | Shared selector |
| 87 | Governance | Playing-time promise audit | Derived from promises and minutes | `buildClubGovernanceState` | Club Governance | `governance_promises` | Shared selector |
| 88 | Governance | Extraction manifest, warnings, fast sync | `extractionManifest.*`, `warnings[]`, `fastSync` | `decoded.extractionManifest`, `mergedWarnings` | Live FM Save Proof, Club Governance | Import prompt reader notes; live context gets `fastSync` only through the header | Import prompt |
| 89 | Governance | Binary forensics and step timings | `binaryForensics.*`, `stepTimingsMs` | `decoded.binaryForensics`, `decoded.stepTimingsMs` | Live FM Save Proof | Not sent | UI only: diagnostics |
| 90 | Governance | Real-save fingerprint manifest | Test fixture, not a save field | `tests/fixtures/real-saves/manifest.json` | Not shown | Not sent | Test-only: R03 |
| 91 | Finances | What-if projection (balance, monthly net, runway, wage headroom) | `monthlyFinances[].netCashflow`, `finances.balance`, `finances.wagePayrollWeekly`, `finances.wageBudgetWeekly` via `buildClubFinancesPanel` | `projectFinanceScenario` (`src/utils/financeScenarios.ts`) | Hub Finances — What if… | Not sent | UI only: user-entered deltas are not save data, and the prompt keeps quoting the decoded snapshot, not a projection |
| 92 | Transfers | Contract expiry centre rows, months left, weekly wage at risk, plan totals | `players[].contractExpiry` / `staff[].expires` via `evaluateTransferAudit` and `staffContractDaysRemaining` | `buildContractExpiryCentre` (`src/utils/contractExpiryCentre.ts`), `suggestedDecisionForVerdict` | Transfers — Expiring soon — players and staff | Same expiry facts as the prompt; the user's renew/sell/release plan is not sent | UI only for the plan: it is a user intention in `fm27_contract_plan_v1`, not a decoded field |
| 93 | Staff | Org chart department, head, headcount and weekly wage per department | `staff[].role` / `staff[].wagePw` via `classifyStaffDepartment`, `getStaffHeadlineDisplay`, `staffContractDaysRemaining` | `buildStaffOrgChart` (`src/utils/staffOrgChart.ts`) | Staff — Org Chart | Same staff facts as the prompt; the head is not sent | UI only for the head: FM27 stores a job title, not a reporting line, so the head is an inference and the Analyst must not be told it as fact |
| 94 | Finances | Multi-move transfer plan: stacked sign/sell/release/wage moves, squad wage and size after, depth per position, cap headroom and runway with the plan | `players[].wagePw` / `players[].position` via `getPositionGroup`, plus the same finance inputs as row 91 | `buildPlanImpact` (`src/utils/transferPlan.ts`), which calls `projectFinanceScenario` for every money figure | Finances — Plan several moves | Same squad and finance facts as the prompt; the plan itself is not sent | UI only for the plan: it is the user's intention in `fm27_command_hub_transfer_plan_v1`, never merged into the save state, and fees are the user's estimates rather than decoded values |
| 95 | All tabs | Share and export: squad, staff, matches, finances and contracts reports, the club card and the read-only link summary | `players[]` (rating, apps, minutes, goals, assists, xG, xA, ability, potential, wage, contract, nation), `staff[]` (role, wage, expiry), `matches[]` (result, score, xG, shots, player of the match), plus the same finance inputs as row 91, via `getRealShirtNumber`, `staffContractDaysRemaining` and `buildFinancesPanelFromSave` | `buildReportRows` / `buildReportCsv` / `buildReportCardModel` (`src/utils/reportExport.ts`) and `buildShareSummary` (`src/utils/shareSummary.ts`) | Share & export sheet, and the read-only shared page | Nothing is sent to the Analyst; the report is an output, not an input | UI only as an output: the report copies decoded values and adds no new facts. The link carries counts, club money totals and the top five ratings, never per-player wages or contracts. A missing wage prints blank and a missing rating prints blank, matching the app dash |
| 96 | All tabs | Money and weekly wage display | Any decoded or derived money value, and any derived attribute 1–20 | `formatClubMoney`, `formatSignedClubMoney`, `formatWeeklyAmount` (`src/utils/clubFinances.ts`), `formatWeeklyWage` (`src/utils/squadViewHelpers.ts`), `clampAttributeValue` (`src/types/fmSave.ts`) | Every tab, the Analyst prompt text and the reports | Same values as the prompt, printed the same way | Shared selector: one formatter per shape. `clubFinances.test.ts` fails if a second compact, weekly or attribute-clamp copy appears |
| 97 | Hub & Analyst | Analyst chat write-back: save date, match log entry, player role/status/condition/note | Model answer over `/api/fm27/tactical-chat` | `parseAnalystChatResponse` (`src/utils/analystResponse.ts`) | Hub & Analyst — chat turn, Match Log, Squad | Not sent: the answer is an input from the model, not a decoded field | Write boundary: only schema-valid player updates, a match with an opponent and score, and a 1–100 condition are accepted; every repair is listed in `issues` and logged |
| 98 | Finances | 12-month Money In vs Money Out cashflow ledger, 12-month average net, lump-sum income months, and SponsorType labels | `monthlyFinances[].totalIncome`, `totalExpenditure`, `incomeExTransfers`, `expenditureExTransfers`, `netTransfers`, `monthlyWageBill`, `netCashflow`, `sponsorships[].kind` | `buildCashflowLedgerSummary`, `formatSponsorKindLabel` (`src/utils/clubFinances.ts`) | Hub Finances (Money In vs Money Out + collapsible 12-month ledger + Sponsorship Deals) | `club_snapshot` (`cashflowLedger.analystSummaryLine` and `sponsorshipSummary`) | Shared selector: UI and Analyst quote the exact same monthly income, outgoings, total wages paid (players+staff), non-wage running costs, 12-month average net, and lump-sum months (R94) |
| 99 | Tactics | Play vs Instructions tactical alignment (possession, passing, xG for/against, shots vs decoded team instructions) | Competitive `matches[]` (filtered via `classifyMatchEntryBucket`) and `lastMatchTactic.teamInstructions` | `buildPlayVsInstructionsReport`, `formatPlayVsInstructionsForAnalyst` (`src/utils/tacticalPlayAndDepth.ts`) | Tactics (`PlayVsInstructionsCard`) | `play_vs_instructions` | Shared selector: excludes friendlies identically and refuses to invent verdicts under 3 competitive matches (R107) |
| 100 | Squad | 3-tier Squad Depth verdicts (First Choice / Backup / Development per position) | `players[]` (`primaryPosition`, `ability`, `potential`, `age`, `squadGroup`, zero raw CA/PA) | `buildThreeTierSquadDepth`, `formatThreeTierDepthForAnalyst` (`src/utils/tacticalPlayAndDepth.ts`) | Squad — Analytics — Depth (`SquadDepthVerdictCard`) | `three_tier_depth` | Shared selector: excludes Loaned Out players identically and ranks strictly by relative stars and age (R107) |
| 101 | Tactics — Training | Mentoring Group Optimiser, Bad-Influence Flagger & Youth Worth Promoting | `players[]` (visible `personality`, `attributes.determination`, `attributes.leadership`, `age`, `squadUnit`, relative `ability`/`potential` stars; zero hidden attributes or raw CA/PA) + `mentoring[]` | `buildMentoringOptimizationPlan`, `formatMentoringPlanForAnalyst` (`src/utils/mentoringOptimizer.ts`) | Tactics — Set Pieces & Training (`MentoringOptimizerCard`) | `mentoring_optimizer` | Shared selector: flags bad influences, audits active groups, recommends unit-matched pairings, and identifies U18/U21 promotion targets identically for UI and Analyst (R108) |
| 102 | Journey | Magazine-Style Season Recap & Awards (competitive record, POTS, YPOTS, Golden Boot, Most Clinical, Best Wage Value, Statement Result) | Competitive `matches[]` (via `classifyMatchEntryBucket`), `players[]`, `leagueStanding`, `bankBalance` (via `formatClubMoney` & `formatWeeklyWage`) | `buildSeasonRecapReport`, `formatSeasonRecapForAnalyst`, `buildSeasonRecapPrompt` (`src/utils/seasonRecapAwards.ts`) | Journey (`SeasonRecapAwardsCard`) | `season_recap_awards` | Shared selector: excludes friendlies identically, omits empty awards rather than inventing winners, and uses shared money/wage formatters (R109) |
| 103 | Hub / Governance / Transfers | fmsave 0.15.0 FM27 27.1.1 fields: player morale (`rawMorale`), player promises (`player_promises()`), board requests (`board_requests()`), active transfer offers (`transfer_offers()`), Academy Coaching & Youth Recruitment (`facilities`), coach training assignments (`training.coachAssignments`), and Training Kit / Shirt Sleeve sponsor labels | `players[].rawMorale`, `governance.clubPromises[]`, `governance.boardRequests[]`, `activeTransferOffers[]`, `facilities.academyCoaching`, `facilities.youthRecruitment`, `training.coachAssignments[]`, `sponsorships[].kind` | `formatPlayerMoraleLabel`, `formatClubFacilitiesSummary`, `formatBoardRequestsSummary`, `formatActiveTransferOffersSummary` (`src/utils/clubGovernanceAndTactics.ts`), `buildDecodedTrainingSummary` (`src/utils/trainingPlanner.ts`), `formatSponsorKindLabel` (`src/utils/clubFinances.ts`) | Player Detail & Squad badges (`morale`), `ClubGovernanceBanner` (`Active Promises`, `Board Requests`), `LiveFmSaveProofCard` (`Facilities`, `Training`), `RecruitmentHeader` (`Active Bids`), Hub Finances (`Sponsorship Deals`) | `governance_promises`, `recruitment`, `training_schedule`, `club_snapshot` / import prompt | Shared selectors: zero invented defaults when a field is absent or unsupported by a build layout; player/staff UIDs resolved to names in mapper (R110) |
| 104 | Squad / Transfers / Matches | fmsave 0.16.0 fields: active loan bids (`loan_offers()`), current-season pressing stats (`pressures_attempted`, `pressures_completed`), and named outfield `MatchPosition` in `player_match_stats` | `activeTransferOffers[]` (`isLoan`, `playingMonthlyFee`), `players[]` (`pressuresAttempted`, `pressuresCompleted`, `pressuresPer90`, `pressureSuccessPct`), `playerMatchStats[][].position` | `formatActiveTransferOffersSummary`, `formatPlayerPressingSummary` (`src/utils/clubGovernanceAndTactics.ts`) | `RecruitmentHeader` (`Active Bids` tooltip/badge), `PlayerOverviewKpiStrip` (`Season Rating` subtitle pressing tag) | `recruitment`, `squad_profiles` (`|Pr:...`) | Shared selectors: zero invented defaults when pressing stats, loan fees, or match positions are absent or unsupported on a build layout (R112) |
| 105 | Squad / Tactics / Player Detail | Pressing Leaders leaderboard, Pressing Execution tactical check, and Recent Match Positions Played | `players[]` (`pressuresAttempted`, `pressuresCompleted`, `pressuresPer90`, `pressureSuccessPct`, `minutes`, `last5Ratings[].position`) + `lastMatchTactic.teamInstructions` | `buildSquadPressingLeaderboard`, `formatSquadPressingForAnalyst`, `summarizeRecentMatchPositions` (`src/utils/pressingAndPositionInsights.ts`), `buildPlayVsInstructionsReport` (`src/utils/tacticalPlayAndDepth.ts`) | `Squad → Analytics → Pressing` (`PressingLeadersCard`), `Tactics` (`PlayVsInstructionsCard` Pressing Execution check), `Player Detail → Attributes` (`Last 5 Match Form` position badges & summary) | `pressing_leaders`, `play_vs_instructions` | Shared selectors: excludes GKs, loaned-out players, and missing pressing counts identically; omits position badges when build does not name outfield positions (R113) |
| 106 | Player Detail | Season Per-90 Output Percentile Pizza Chart | `players[]` (`minutes`, `goals`, `xGPer90`, `xAPer90`, `prPassesPer90`, `drbPer90`, `rating`, `pressuresAttempted`, `pressuresPer90`, `pressureSuccessPct`, `intPer90`, `tckPct`, `xGPrevented`, `savesTotal`) + `divisionBenchmarks` | `buildPlayerOutputPizzaModel` (`src/utils/playerOutputPizza.ts`) | `Player Detail → Engine & Charts` (`OutputPercentilePizzaChart`) | UI presentation over already-shared per-90 `squad_profiles` stats | Enforces 90-minute minimum sample guard, ranks 0–100 against squad or position-group cohort, honestly labels missing metrics as `--` and per-90 rankings as club-scoped (R115) |
| 107 | Matches / Analyst | Rolling 5-Match Competitive xG & Tactical Trendline | `matches[]` (`competition`, `opponent`, `venue`, `result`, `score`, `xGFor`, `xGAgainst`) | `buildRollingXgTrend`, `formatRollingXgTrendSummary` (`src/utils/rollingXgTrend.ts`, via `classifyMatchEntryBucket`) | `Matches → Trends & xG` (`RollingXgTrendChart`) | `recent_matches` (`Rolling xG Trend: ...`) | Shared selector: excludes friendlies and missing xG rows identically, plots green/red dominance bands, and feeds the exact same rolling xG verdict to UI and AI Analyst (R116) |
| 108 | Squad / Transfers / Analyst | Head-to-Head 2-Player Visual Comparison & Edge Callouts | `players[]` + `recruitmentTargets[]` (`attributes`, `ability`, `wagePw`/`weeklyWage`, `age`, `minutes`, `xGPer90`, `xAPer90`, `prPassesPer90`, `pressuresPer90`, `intPer90`, `rating`, `savesTotal`, `xGPrevented`) | `buildHeadToHeadComparison`, `buildHeadToHeadAnalystPrompt`, `resolveCompareTrayComparable` (`src/utils/headToHeadComparison.ts`, via `evaluateDualPhaseRoles` and `formatWeeklyWage`) | `Squad → Compare` (`SquadCompareView` + `HeadToHeadPanel`), `Compare Tray` (`SelectionCompareDock`), `Transfers → Shortlist` (`CompareTargetModal`) | 1-tap `Ask Analyst` handoff prompt | Shared selector for squad-vs-squad (including GK shot-stopping), squad-vs-shortlist, and shortlist-vs-shortlist comparisons: zero raw CA/PA, prints missing/£0 wages as `--`, and hands off the exact same edge summary to the Analyst (R117, R133) |
| 109 | Hub / Governance / Transfers / Squad | `fmsave 0.17.0` fields: Club Vision competition objectives (`competition_objectives()`), submitted contract renewals (`pending_contract_renewals()`), agent contract discussions (`agent_contract_discussions()`), preferred-position/role promises, verified FM27 morale labels (`moraleLabel`), unused monthly loan fees, wide `MatchPosition` codes (`WBR`/`WBL`/`MR`/`ML`), and explicit `subApps` | `governance.boardObjectives[]`, `governance.pendingContractRenewals[]`, `governance.agentContractDiscussions[]`, `governance.clubPromises[].position`/`role`, `players[].moraleLabel`/`subApps`, `activeTransferOffers[].unusedMonthlyFee`, `playerMatchStats[][].position` | `formatPlayerMoraleLabel`, `formatPendingContractRenewalsSummary`, `formatAgentContractDiscussionsSummary`, `formatActiveTransferOffersSummary` (`src/utils/clubGovernanceAndTactics.ts`), `buildMobileClubHomeSummary` (`src/utils/mobileClubHomeSummary.ts`) | `ClubGovernanceBanner` (`Pending Contract Renewals`, `Agent Contract Talks`, `Active Promises`, `Board Targets`), `MobileClubHome` (`Contract Negotiations` Action Radar alert), `RecruitmentHeader` (`Active Bids`), Player Detail (`morale`) | `governance_promises`, `recruitment`, `squad_profiles` | Shared selectors: graceful empty fallback on builds without layout support (e.g. `27.1.0`), zero invented defaults, zero raw CA/PA (R121) |
| 110 | Tactics — Set Pieces & Training / Analyst | Decoded in-game set-piece routines & slot summary | `setPieces.routines[]`, `setPieces.totalSlots` | `formatDecodedSetPiecesSummary` (`src/utils/trainingPlanner.ts`) | `SetPiecesAndTraining` (compact saved-routines summary pill) | `set_pieces` (`Saved In-Game Set Pieces: ...`) | Shared selector: closes the last unused football field in `decoderFieldCoverage.ts`, returning `null` cleanly when absent (R122) |
| 111 | Tactics / Training / Transfers / Analyst | Verified FM27 Knowledge Base live grounding & contextual `FM27 Why` deep-links | `FM27_KNOWLEDGE_BASE` (`src/data/fm27KnowledgeBase.ts`) + live save signals (`playVsInstructionsReport`, `mentoringPlan`, `transferAudit`, `gov`, `setPieces`) | `buildLiveKnowledgeGroundingBlock`, `FM27_SECTION_KNOWLEDGE_TOPICS` (`src/utils/knowledgeGrounding.ts`) | `KnowledgeBasePanel` (`initialQuery` deep-link from `PlayVsInstructionsCard`, `MentoringOptimizerCard`, `RecruitmentHeader`) | `fm27_knowledge_grounding` (`P1`, capped at 1,100 chars) | Shared grounding source: lazy-loaded with the Analyst chunk (0 KB initial bundle impact), zero extra mobile banners, zero raw CA/PA (R123) |
| 112 | Home / Squad / Staff / Journey / Analyst | Full trialist isolation (`onTrial`), real club backroom alerts (excluding global Job Centre), primary-position sort, zero-fake-rating analytics, and secondary reserve-manager labelling | `players[].onTrial` (all trialists scrub `expires`/`contractExpiryMonths`/`contractDetails`, `?v=40`), `staff[].role` (`Reserve / Youth Manager` disambiguation) | `buildMobileClubHomeSummary` (via `countMissingNonBoardStaffRoles`), `hydratePlayerMerge`, `hydrateStaff`, `evaluateSquadPlayerCard`, `buildProgressionSnapshot`, `diffSaveHistoryPoints`, `buildWageValueRows`, `getSquadPositionOrder` | Home (`MobileClubHome`), Squad (`SquadCardsList`, `SquadProgressionView`, `SquadScatterAndPlannerCharts`, `WageValueChart`), Finances (`TransferPlanSandbox`), Staff (`StaffDirectory`), `KnowledgeBasePanel`, `ShortlistView` | `squad_profiles` (`[ON TRIAL]` non-signed guardrail), `journey_report` (trialists excluded from Arrivals/Turnover & negative same-season minute deltas clamped) | Shared selectors & strict zero-fake-data guards across UI and Analyst (R125) |
| 113 | Home / Transfers / Diagnostics / Decoder | Shared 12-month contract expiry count parity, deduplicated Expiring Soon view, shortlist upgrade scoring aligned with Head-to-Head Compare, and verified FM27 `27.1.1+2511875` layout registration (`?v=41`) | `players[].expires`, `players[].onTrial`, `recruitmentTargets[]`, `meta.patchCompatibility`, `playerMatchStats` (`fm27_27_1_1.MATCH_RECORDS`) | `resolvePlayerContractMonthsLeft`, `countExpiringPlayerContracts` (`src/utils/contractExpiryHelper.ts`), `buildSquadTransferAudit` (`src/utils/transferAudit.ts`), `buildContractExpiryCentre` (`src/utils/contractExpiryCentre.ts`), `evaluateInGameShortlist` (`src/utils/shortlistAdviceEngine.ts`), `apply_fmsave_runtime_patches` & `register_dynamic_fm27_build` (`public/fm_layout_patcher.py`) | Home (`MobileClubHome`), Transfers (`RecruitmentHeader`, `ContractExpiryCentre`, `ContractHorizonView` 12m+ drawer, `ShortlistView`, `CompareTargetModal`), Save Diagnostics (`SaveCompatibilityPanel`) | `recruitment` (contract expiry counts), `save_compatibility` (verified `27.1.1+2511875`), `squad_profiles` (`last5Ratings` from restored `player_match_stats`) | Zero-dependency contract expiry selector shared across Home and Transfers; unknown/£0 target wages never fake weekly savings or negative `+-` upgrade text; `fm27_27_1_1` preserves its own `MatchRecordLayout` without collision (R126) |
| 114 | Transfers / Analyst | Squad dynamics protection (current season form, leadership/captaincy, active mentoring groups), truthful `fmsave 0.17.0` future-transfer/captaincy scope note, plain-English depth phrasing, and differentiated Fast/Deep/Max Analyst depth | `players[].rating`/`minutes`/`goals`/`assists`/`attributes.leadership`/`personality`, `mentoring[]` (`fmsave 0.17.0` does not expose agreed future incoming transfers/loans or explicit armbands) | `buildSquadTransferAudit` (`src/utils/transferAudit.ts`), `buildLiveTacticalAnalystContext` (`src/utils/tacticalAnalystContext.ts`), `buildReasoningDepthGuidance` & `buildTacticalChatSystemPrompt` (`server/prompts.ts`) | Transfers (`SquadAdviceView` via `AppMainContent`), AI Analyst (`AnalystComposer`, `AnalystChatFeed`) | `league_level_and_loans`, `transfers_depth`, `transfers_action_plan` | Shared `mentoringGroups` passed into `buildSquadTransferAudit` on both UI and Analyst; in-form leaders/mentors are never flagged to sell purely on wage; raw `2Sen/3Ready` shorthand removed; Fast/Deep/Max tiers receive explicit depth instructions (R127) |
| 115 | Squad / Analytics | Category-first Squad sorting across all decoded metrics & full 14-zone FM27 Pitch Zone Strength Heatmap (`ST`, `LW`, `AM`, `RW`, `LM`, `CM`, `RM`, `LWB`, `DM`, `RWB`, `LB`, `CB`, `RB`, `GK`) | `players[]` (decoded attributes, per-90 stats, `pressuresPer90`, `xGPrevented`, `savesTotal`, `condition`, `sharpness`, `rawMorale`, `heightCm`, `position`, `secondaryPositions`, `positionRatings`, `onTrial`) | `SQUAD_SORT_CATEGORIES`, `SQUAD_SORT_OPTIONS`, `formatActiveSortBadge` (`src/utils/squadSortCatalog.ts`), `readSquadSortNumericValue` (`src/utils/squadViewHelpers.ts`), `expandFmPositionKeys`, `buildPitchZoneHeatmap` (`src/utils/mobileAnalyticsSelectors.ts`) | Squad (`SquadListToolbar`, `SquadCardsList`), Squad → Analytics → Pitch Map (`PitchZoneHeatmap`) | UI presentation over already-shared `squad_profiles` and `three_tier_depth` | Zero fake defaults (`--` for missing metrics, capped `300M` valuations excluded from numeric sort, trialists excluded from club pitch-map depth, `LM`/`RM` and `LWB`/`RWB` separated from `LW`/`RW` and `LB`/`RB`) (R132, R134) |

## Shared selectors the test enforces

`src/utils/dataParityContract.test.ts` checks that the following selectors are still used by both a UI file and an Analyst file. It also checks that this document names every selector and that the referenced files exist. The test is a tripwire, not a substitute for tracing a new field by hand.

| Selector | UI owner | Analyst owner |
| --- | --- | --- |
| `formatWeeklyWage` | `src/components/PlayerDetailModal.tsx` | `src/utils/tacticalAnalystContext.ts` |
| `formatContractExpiry` | `src/components/PlayerDetailModal.tsx` | `src/utils/tacticalAnalystContext.ts` |
| `formatAge` | `src/components/PlayerDetailModal.tsx` | `src/utils/tacticalAnalystContext.ts` |
| `hasPlayerMatchStats` | `src/utils/squadViewHelpers.ts` (shared row builder) | `src/utils/tacticalAnalystContext.ts` |
| `describeSquadPool` | `src/components/AutoSyncWorkspace.tsx` | `src/utils/tacticalAnalystContext.ts` |
| `processIncomingFiles` | `src/hooks/useFmFileIngest.ts` | Not sent: the intake publishes the decoded save, then the shared selectors above apply |
| `computeCompetitiveSummary` | `src/hooks/useCampaignSummaries.ts` | `src/utils/tacticalAnalystContext.ts` |
| `classifyMatchEntryBucket` | `src/components/MatchLogArchive.tsx` | `src/utils/tacticalAnalystContext.ts` |
| `analyzePlayerCard` | `src/components/PlayerDetailModal.tsx` | `src/utils/tacticalAnalystContext.ts` |
| `rankRolesForPlayer` / `RankedRoleFit` weights | `src/components/PlayerDetailModal.tsx` | `src/utils/tacticalAnalystContext.ts` squad BF% from the same `bestIpRole` |
| `evaluatePlayerMetaScore` | `src/components/PlayerDetailModal.tsx` | `src/utils/fmfShortlistExporter.ts` |
| `buildSquadTransferAudit` | `src/components/RecruitmentWorkspace.tsx` | `src/utils/tacticalAnalystContext.ts` |
| `buildDynamicSetPieceRoutines` | `src/components/SetPiecesAndTraining.tsx` | `src/utils/tacticalAnalystContext.ts` |
| `buildLastMatchTacticBlueprint` | `src/components/LastMatchTacticBlueprintCard.tsx` | `src/utils/tacticalAnalystContext.ts` |
| `buildClubGovernanceState` | `src/hooks/useLiveGovernance.ts` | `src/utils/tacticalAnalystContext.ts` |
| `resolveSquadPlannerSlotMeta` | `src/components/charts/SquadScatterAndPlannerCharts.tsx` | `src/utils/tacticalAnalystContext.ts` |
| `normalizeJobVacancy` | `src/components/StaffDirectory.tsx` | `src/utils/tacticalAnalystContext.ts` |
| `isStaffContractExpiringSoon` | `src/components/StaffDirectory.tsx` | `src/utils/tacticalAnalystContext.ts` |
| `getStaffHeadlineDisplay` | `src/components/StaffDirectory.tsx` | `src/utils/tacticalAnalystContext.ts` |
| `buildUnifiedStaffMatrix` | `src/components/StaffDirectory.tsx` | `src/utils/tacticalAnalystContext.ts` |
| `PREFERRED_JOB_AFFINITY_CAPTION` | `src/components/StaffDetailModal.tsx` | `src/utils/tacticalAnalystContext.ts` |
| `computeStaffKpiSummary` | `src/components/StaffDirectory.tsx` | `src/utils/tacticalAnalystContext.ts` uses `formatWeeklyStaffPayroll` |
| `buildClubFinancesPanel` | `src/components/AutoSyncWorkspace.tsx` | `src/utils/tacticalAnalystContext.ts` uses `buildSponsorshipPanelRows` |
| `buildSponsorshipPanelRows` | `src/components/AutoSyncWorkspace.tsx` through the panel | `src/utils/tacticalAnalystContext.ts` |
| `resolveSaveCompatibility` | `src/components/AutoSyncWorkspace.tsx` → `SaveCompatibilityPanel` | `src/utils/tacticalAnalystContext.ts` `save_compatibility` |
| `mergeAnalystCitations` | `src/components/AutoSyncWorkspace.tsx` Grounded in footer | `server/prompts.ts` citation law + `sourceCitations[]` |

## Known gaps

These are real mismatches or unused fields. They are not fixed in R04 because R04 is the map, not the repair. Each has an owner in the roadmap.

R10 closed the journey-report wage gap: `diffSaveHistoryPoints` now uses `computeSquadWageSubtotal`, records missing-wage counts, and both the Journey panel and the Analyst line say when the total covers known wages only.

R11 closed the build-compatibility gap: `resolveSaveCompatibility` gives the Hub Data tab and the Analyst the same verified, supported, untested or unsupported answer, with the changed fields and the behavior for that save.

| Gap | Current state | User-visible consequence | Owner |
| --- | --- | --- | --- |
| Scouting budget | Closed in **R68**: formatted via `formatScoutingBudgetLabel` in both Hub Finances and Analyst `club_snapshot`. | None. | Done (R68) |
| Full match detail in the live Analyst | Closed in **R103**: `formatCompactMatchStatsSummary` supplies possession, shots, CCC, and pass completion to both `MatchLogCard` and live Analyst `recent_matches`. | None. | Done (R103) |
| Training plan in the live Analyst | Closed in **R103**: `buildDecodedTrainingSummary` supplies the active decoded training week & key sessions to both `LiveFmSaveProofCard` and live Analyst `training_schedule`. | None. | Done (R103) |

## Deliberate omissions

These are UI-only by design. They are not gaps, and the Analyst should not invent them.

| Value | Why it stays out of the live prompt |
| --- | --- |
| Nationality, preferred foot, height, morale, personality for every squad player | The live prompt has a hard character budget. The decision attributes, form, role fit, and contract facts matter more per player. |
| Full per-90 defensive and possession table | The Squad and Player detail surfaces hold the detail; the Analyst gets the decision attributes and season production. |
| Six individual Preferred Job Affinity values per staff member | The Analyst gets the one-line affinity summary and the caption that says the values are preference, not ability. Sending all six for every staff member would crowd out the department ratings and payroll. |
| Staff attribute table | The Analyst gets the department rating and matrix lead, which is the user-facing conclusion. |
| Average staff rating | A single average is easy to misread across a mixed backroom. The Analyst quotes department ratings and payroll instead. |
| Momentum, season chronicle, and post-match debrief | These are presentation layers over the same matches; the Analyst gets the scoped record and recent results. |
| Contract horizon summary | The Analyst gets the expiry lists and transfer action plan, which use the same advice rows. |
| Binary forensics, step timings, and the real-save fingerprint manifest | Diagnostics and CI proof, not football decisions. |

## Changing a field

1. Change the decoder only with a Python fixture and expectation.
2. Add or update the TypeScript type and the hydrator in the same change.
3. Put the calculation or formatting in a selector under `src/utils/` if more than one surface needs it.
4. Import that selector in the UI component and in `tacticalAnalystContext.ts`. Do not reformat the value inside the prompt.
5. Add the row to this table, including the decoder key, selector, UI owner, Analyst block, and status.
6. Add or update a test that exercises the real selector. If the value is UI-only, record why here.
7. Run `npx tsc --noEmit && npm run lint && npm test && npm run build && npm run ui:audit`.

## Verification

- `src/utils/dataParityContract.test.ts` checks the shared-selector tripwires, the required table sections, and the roadmap link.
- Existing parity tests cover the individual domains: `financesStaffOverhaul.test.ts`, `phase5AnalystAndConsistency.test.ts`, `staffRatings.test.ts`, `clubFinances.test.ts`, and `fmSaveHydrator.test.ts`. `crossTabConsistency.test.ts` checks staff ratings, staff payroll, finance totals, squad pool counts, expiry windows and journey wage totals across Hub, Squad, Staff and Analyst. `fm27SaveCompatibility.test.ts` checks the matrix, the UI panel, the Analyst block and the unsupported-save message. `playerCardAnalysis.test.ts` checks role weights, thresholds, missing attributes and the nearest alternative. `analystCitations.test.ts` checks the prompt law, schema field, inline extraction, persisted citations, offline citations and the response footer.
- R03's real-save regression suite covers the decoder fingerprint separately.
