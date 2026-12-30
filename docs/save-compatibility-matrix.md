# FM27 save compatibility matrix

R11 records which FM27 patches and save formats the Hub can trust, which fields changed, and what happens with a save outside the matrix.

The code is `src/utils/fm27SaveCompatibility.ts`. The Hub Data tab and the Analyst prompt both use `resolveSaveCompatibility`, so they cannot disagree about a save.

## Matrix

| Build family | Status | Layout | Tested fmsave versions | Fields that changed |
| --- | --- | --- | --- | --- |
| FM27 27.1.1 (`27.1.1`, `27.1.1+2511875`) | Verified | 27.1 | 0.18.0 – 0.26.2 | Player `individualTrainingIntensity` (verified on `27.1.1`, `27.2.0`, and `27.2.1` in `fmsave 0.26.2`), Player `weakerFootTraining`, Staff `scoutingKnowledge`, club `captaincy`, `boardObjectives` (`competition_objectives`), plain-integer `1..20` facility grades (verified on `27.1.1`, `27.2.0`, and `27.2.1` in `fmsave 0.26.2`), loan offer wage share percentages `playingWagePercent` / `unusedWagePercent` (verified on `27.1.1`, `27.2.0`, and `27.2.1`, schema `36` only), promise preferred-position and role labels (`27.1.1` only; empty on `27.2.0` and `27.2.1`), and board rejection news (`27.1.1` only; empty on `27.2.0` and `27.2.1`) |
| FM27 27.1.x (`27.1.0`, `27.1.0+2505117`) | Verified | 27.1 | 0.14.1 – 0.26.2 | Staff Preferred Jobs (`job_ratings`), staff secondary job, sponsorship `dates_reordered`, ClubTable 5-byte finance tail, tactics set-piece markers |
| FM27 27.0.x (`27.0`, `27.0.1`) | Supported | 27.0 | 0.14.0 – 0.26.2 | ClubTable 0-byte finance tail, no staff Preferred Jobs, older tactics set-piece layout |
| FM27 27.2.0 / 27.2.1 (`27.2.0+2531741`, `27.2.1+2536568`) | Verified | 27.2 native | 0.18.6 – 0.26.2 | Native 27.2 `STADIUM_TABLE`, `TRAINING`, `COMPETITION_ID_PAIRS`, 63-marker `TACTICS` patching, 27.2 captaincy schema `(24, 27)`, governance build-gate unlocks (including `boardObjectives`), verified `27.2.1` `PlayerSeasonStats.{average_rating,clearances,penalties_faced,penalties_saved}` (including goalkeeper `clearances`, with goalkeeper tackle counts returning missing values on `27.2.1`), `27.2.0`/`27.2.1` training weeks and mentoring groups after optional calendar record extensions, counted contract terms for `agent_contract_discussions` and `pending_contract_renewals`, and verified `27.2.0`/`27.2.1` decoding of `individualTrainingIntensity`, plain-integer `1..20` facility grades, and loan offer wage share percentages (`playingWagePercent` / `unusedWagePercent`, schema `36` only) in `fmsave 0.26.2`; promise preferred-position/role labels and board rejection news decode on `27.1.1` only (empty on `27.2.0` and `27.2.1`); later `27.2.2+` builds inherit `27.2` as Untested |
| Any other build | Unsupported | none | unknown | none trusted |

## What happens by status

- Verified: the known 27.1 or 27.2 native layout is used. The Hub expects the verified fields above to decode cleanly. If the decoder still attaches an advisory on a known build, the Hub flags the banner for attention and passes the advisory to the Analyst.
- Supported: the save uses the 27.0 layout. The Hub decodes it, but 27.1-only fields can be absent. Any decoder advisory still raises an attention warning.
- Partial decode: a known Verified or Supported build had one or more reader-rejected (`unavailable`) or `fallback` sections (excluding internal `binary_forensics` and normal empty optional sections). The Hub switches the status badge and banner to amber, lists each affected section, surfaces any decoder advisory, and warns the Analyst not to assume those sections are empty in-game.
- Untested: the import continues with the closest 27.x layout. The Hub and the Analyst say so, and the user should check fallback or unavailable sections before trusting edge-case fields.
- Unsupported: this is not a recognised FM27 27.x save. The Hub does not trust any FM27 field from it. Import a save from a supported 27.0, 27.1, or 27.2 build.

A build that reports `isFm27: false` or a non-FM27 game name is always unsupported, even if its version string looks like 27.x.

## Where the user sees it

- Hub → Data Quality sub-tab → Save Compatibility panel.
- Analyst prompt → `=== SAVE COMPATIBILITY ===` block.

The panel shows the detected build, save format version, save structure, status, changed fields, the current behavior message, any affected save sections or decoder advisory note, and the full known-build list. The Analyst block carries the same status, fields, degraded sections, decoder advisory, and behavior sentence.

## Adding a build

1. Import a real save from the new build.
2. Record the build string, fmsave version, detected layout base, and each section's status.
3. Compare the changed fields with the table.
4. Add a row to `FM27_SAVE_COMPATIBILITY_MATRIX` and the doc table.
5. Add a test in `src/utils/fm27SaveCompatibility.test.ts` for the new status and message.
6. Run `npx tsc --noEmit && npm run lint && npm test && npm run build && npm run ui:audit`.

## fmsave 0.26.2 build gates & additive capabilities

- **Build-gated fields:** In `fmsave 0.26.2`, two FM27 fields remain actively build-gated to prevent misreads: promise preferred-position/role labels (`governance.clubPromises`) and board rejection news (`governance.boardRequests`) decode on verified `27.1.1` only (empty on `27.2.0` and `27.2.1`). Meanwhile, `individualTrainingIntensity`, plain-integer `1..20` facility grades (`facilities.training` / `facilities.youth`), and loan offer wage share percentages (`playingWagePercent` and `unusedWagePercent`, schema `36` only) are unlocked in both upstream `fmsave 0.26.1`–`0.26.2` and the Hub's live fast-path adapter/mapper on `27.1.1`, `27.2.0`, and `27.2.1`.
- **Additive capabilities:** `fmsave 0.26.2` adds `allow_calendar_variants` facility recovery for `27.2.0`/`27.2.1`, multi-header facility bounding fixes, `YouthRecruitment.FAIRLY_BASIC` (`8`) and `EXCELLENT` (`17`) labels, and optional `SeasonStatsLayout.goalkeeper_xg_offsets` with nullable `expected_goals_prevented` for `27.2.1` goalkeepers, building on `0.26.1` (FM27 `27.2.1+2536568` facility grades `#138`, submitted loan wage shares `#142`, and individual training intensity `#151`, now unlocked live in the Hub fast-path adapter/mapper), `0.26.0` (`Player.retirement_announcement_date`, `Player.retirement_date` (`#213`), `ValidationReport.field_status()`, and `__setstate__` pickle restoration fixes on `ContractChainEntry`, `Player`, and `ScoutedPlayer`), `0.25.0` (`ContractOfferStatus` and `ContractChainEntry.offer_status` for future FM27 contracts, `#207`), `0.23.0`–`0.24.0` (`Save.reader_availability()` loan offer checks, raw FM27 player fatigue, `SaveInfo.career_id`, `27.2.1` goalkeeper `penalties_faced`/`penalties_saved` with GK tackle counts returning missing values, `27.2.0`/`27.2.1` training weeks and mentoring groups after optional calendar record extensions, and FM26 multiplayer manager scoping), `TeamType` / `TeamTableLayout` metadata, structured `UnknownBuildWarning` fields, and compact person boundary fixes across the five shipped FM27 layouts (`27.0.0`–`27.2.1`).
- **Contract-chain semantics (`#207`):** In `fmsave 0.25.0` (PR `#211`), the adapter and mapper filter future `contract.chain` entries via `ContractChainEntry.offer_status` to `ACCEPTED` or absent only (R815, excluding `OPEN`, `NOT_ACCEPTED`, and `UNKNOWN` offers). Because upstream `fmsave 0.25.0` notes that `ACCEPTED` offers can still await club confirmation, a future start date alone still does not prove a confirmed transfer; shortlist filtering for future contract entries remains opt-in, and UI/Analyst surfaces label decoded `contract.chain` entries as unconfirmed future contract records.
- **CI enforcement:** `FM27_REQUIRE_FMSAVE=1` and the offline `npm run check:fmsave:sync` gate inside `npm run verify:gate` ensure pins, matrix rows, knowledge base entries, and docs stay in lockstep.
