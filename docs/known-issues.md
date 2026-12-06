# Known Issues & Bug Sweep Ledger

Last updated: 1 December 2026
Last sweep: **R65 (post-Wave 19 / R118–R120)** (`npm run bug:hunt`, `npm run mobile:gate`, `npm run sanity:check`, and `npm run a11y:audit` on `auto_save.fm`, 252.3 MB, `390×844`, `412×915`, and `1440×900`) — **CLEAN (0 open P0, 0 open P1, 0 open P2; 43/43 accessibility checks clean; 2.36 / 2.13 median mobile screens)**.

## Recurring Sweep Cadence (R65)

Run both real-save gates after every release and before starting a new roadmap item:

```bash
npm run build
NODE_ENV=production PORT=12000 npm start &
npm run bug:hunt -- --save=.agents_tmp/uploads/auto_save.fm
npm run mobile:gate -- --save=.agents_tmp/uploads/auto_save.fm
```

Rules:
- Every user-reported bug enters **Open Issues** the same day with severity (`P0`/`P1`/`P2`) and reproduction steps.
- No bug is moved to **Resolved Issues** without a guarding regression test (or a written reason why it cannot be automated).
- Append every sweep to **Sweep History** below.

## Open Issues

| ID | Severity | Area | Repro Steps | Status | Guarding Test |
| --- | --- | --- | --- | --- | --- |
| *(none)* | - | - | - | - | - |

## Resolved Issues

| ID | Severity | Area | Summary & Repro Steps | Status | Guarding Test / Check |
| --- | --- | --- | --- | --- | --- |
| BUG-001 | P1 | Share & Export | Open Share & Export on mobile, switch between Staff/Matches/Finances/Contracts; previously card preview and PNG filename stayed on generic club/squad. | Fixed (R56, PR #165) | `src/utils/reportExport.test.ts` (`buildReportCardModel and SVG reflect every selected report kind (R56)`) |
| BUG-002 | P2 | Mobile Scroll Depth | Open Squad or Staff on `390×844` with a real save; previously Squad was 11.02 screens and Staff 8.35 screens (7.55-screen median). | Fixed (R57, PR #166) | `npm run mobile:gate` (`390×844`: 4.18 screens, -44.6%; `412×915`: 3.71 screens, -46.2%) |
| BUG-003 | P2 | Mobile Overlays | Open a detail sheet without a custom footer on mobile; previously only a top-right `X` close button existed out of thumb reach. | Fixed (R58, PR #167) | `MobileSheetFrame` built-in sticky `sm:hidden` 44px **Done** footer + `npm run bug:hunt` |
| BUG-004 | P1 | Contract Plan Safety | Tap `Clear plan (N)` in Transfers → Contracts; previously wiped all planned decisions without confirmation. | Fixed (R61, PR #169) | Two-step inline confirmation in `ContractExpiryCentre.tsx` |
| BUG-005 | P1 | Analyst Chat | Ask a tactical or match-plan question in Analyst chat with 2+ saves loaded; previously defaulted to `fast_lite`, stuffed `[Hub · ...]` inline brackets into every heading/sentence, leaked raw `*italics*` and `---` dividers, and prepended an unrequested Save-to-Save Journey Audit. | Fixed (R78) | `src/utils/analystMarkdown.test.ts`, `src/utils/analystCitations.test.ts`, `src/services/chatStorage.test.ts` |
| BUG-006 | P1 | Mobile Overlays / Knowledge Base | Tap **FM27 Knowledge Base** (or **Share**) from inside the mobile menu; previously `useSheetHistory` called `window.history.back()` synchronously on menu close, whose async `popstate` immediately closed the newly opened Knowledge Base modal. | Fixed (R80) | `src/hooks/useHistoryNavigation.test.ts` (`queueMicrotask` guard in `useSheetHistory`) |
| BUG-007 | P1 | AI Analyst / Position Grounding | Ask the Analyst about squad sales/midfield depth on a real save; previously `TRANSFERS & SQUAD ADVICE ACTION PLAN` and `WageRelief50-100%` omitted player positions (e.g. `Wolf Ackx(£541/wk,IN-GAME SURPLUS, promote Mykhailo Dubrovnyi)`), causing the model to conflate surplus forward Wolf Ackx (`STC, AML`) with the adjacent `CM` gap while still recommending promoting striker Mykhailo Dubrovnyi (`STC`). | Fixed (R65) | `src/utils/tacticalAnalystContext.test.ts` (`transfers_action_plan and WageRelief include exact player and successor positions`) |
| BUG-008 | P1 | Save Import / Sync Warning | Import a `.fm` save and view the Hub while Stage 4/4 (`Fixtures & match results`) is still running in the background; previously `AutoSyncWorkspace` ran pre-flight validation mid-import and flashed a yellow `Sync Status Warning · Save Data Failed Extraction — Re-import Required` banner for `Next Opponent` even though Stage 4/4 was still decoding it. | Fixed (R95) | `src/utils/analystFeedHelpers.test.ts` (`shouldShowPreFlightWarningBanner suppresses re-import warning while import is still running (BUG-008)`) |
| BUG-009 | P2 | Hub Finances / Payroll Clarity | Open `Finances → Weekly Payroll Breakdown`; previously showed developer jargon (`Player Wage Bill (Canonical)`), no combined Player + Staff weekly total, unclear wording on why `Squad Wage Subtotal` is lower than `Player Wage Bill`, and repeated `Main Kit` twice in Sponsorship Deals. | Fixed (R95) | `src/utils/clubFinances.test.ts` (`combinedKnownWeeklyPayroll`) & `src/utils/financesStaffOverhaul.test.ts` |
| BUG-010 | P1 | AI Analyst / Shortlist Context & Attributes | Ask the Analyst about shortlisted players by attribute (e.g. "any on my shortlist with good stamina?") and follow up with "names"; previously `recruitment` was `tier: 'P2'` (compacted/dropped under full-squad context budgets), omitted all decoded attributes (including Stamina), hid `below_squad_level` / extra shortlist rows, and ignored conversation history on follow-ups, causing the Analyst to omit names and repeat the same non-answer. | Fixed (R65) | `src/utils/shortlistAnalystContext.test.ts` |
| BUG-011 | P1 | Decoder / Squad / Transfers / Analyst | Load a `.fm` save containing a player on trial; previously `fm-save-mapper.py` never emitted `onTrial` (defaulting their `promisedPlayingTime` to `Squad Player`), so trialists were classed as permanent senior/contracted players across Squad, Transfers, Contract Expiry Centre, 3-Tier Depth, and the AI Analyst. | Fixed (R65) | `tests/python/test_fm_save_mapper.py` (`TestOnTrialPlayerDetection`), `src/utils/trialistClassification.test.ts` |
| BUG-012 | P1 | Decoder / Squad / Finances / Analyst | Load a `.fm` save containing a **contracted trialist** (on trial from another club, e.g. Josias Lama on trial at KVV Zelzate from FC Lubumbashi Sport); previously `_is_player_on_trial` only detected free-agent trialists and `step_players` emitted the parent club's weekly wage (`£851/wk`), 2029 expiry, playing-time promise, and clauses onto the managed club's squad and wage subtotal. | Fixed (R65) | `tests/python/test_fm_save_mapper.py` (`test_detects_contracted_trialist_from_another_club_and_scrubs_parent_clauses`), verified on `Kvv Zelzate 3.10.27.fm` |
| BUG-013 | P1 | Mobile PWA / Check for Updates | Tap **Check for Updates** in the mobile `☰` menu when the browser Service Worker `reg.update()` or `getRegistration()` hangs/stalls; previously had no timeout, leaving the button disabled and spinning indefinitely, and lazy `getRegistration()` skipped binding `updatefound`/`statechange` listeners. | Fixed (R65) | `src/utils/pwaUpdateCheck.test.ts` (`checkRegistrationForUpdateNow stops spinning on stalled reg.update() timeout`, `short-circuits when already waiting`) |
| BUG-014 | P1 | Hydrator / Trialists & Wages | Re-sync a `.fm` save on top of an existing squad where a contracted trialist previously had a parent-club wage (e.g. `£851/wk`) and expiry (`2029`) stored from before BUG-012; previously `hydratePlayerMerge.ts` skipped updating `wagePw` when `dp.wagePw === 0` and skipped clearing `expires`/`contractExpiryMonths`/`contractDetails` for `onTrial: true`, leaving the stale `£851/wk` wage in Squad, Finances, and Analyst. | Fixed (R65) | `src/utils/trialistClassification.test.ts` (`BUG-014: re-syncing a trialist clears stale parent-club wage, expiry, and contract details`) |
| BUG-015 | P2 | Accessibility / WCAG 2.5.3 Label Match | Run `npm run a11y:audit` on desktop and mobile with a real `.fm` save; previously `AnalystComposer` (`Import .fm / Image`) and `DetailEntitySwitcherBar` picker button had `aria-label` strings that did not contain their visible text (`label-content-name-mismatch`). | Fixed (R65) | `npm run a11y:audit -- --save=.agents_tmp/uploads/auto_save.fm` (**43/43 PASS** across desktop & mobile) |
| BUG-016 | P2 | Mobile Accessibility / Player Card Contrast & `VS` Label | Run `npm run a11y:audit` on `390x844` Squad; previously `MobilePlayerCard` used `dark:text-slate-500` (3.74:1) on potential star ratings and `aria-label="Compare <name>"` without the visible `"VS"` text (WCAG 2.5.3 `label-content-name-mismatch`). | Fixed (R149) | `src/utils/accessibilityContract.test.ts`, `src/utils/r136PlayerCardAndRoleCharts.test.ts`, `npm run a11y:audit -- --save=.agents_tmp/uploads/auto_save.fm` (**43/43 PASS**) |
| BUG-017 | P2 | Mobile Landscape Touch Targets | Run `npm run device:matrix` on `android-landscape` (`844x390`); previously `RecruitmentHeader` `FM27 Why` (and scope buttons when active) dropped to `32px` height via `sm:min-h-[32px]` above 640px width. | Fixed (R149) | `npm run device:matrix` (**7/7 profiles clean** including `android-landscape` & `pixel-10-pro-xl`) & `npm run ui:audit` (**0** targets `< 36px`) |

## Sweep History

| Date | Roadmap | Viewports | Save | Result |
| --- | --- | --- | --- | --- |
| 28 Nov 2026 | R59 | `390×844`, `1440×900` | `auto_save.fm` (252.3 MB) | CLEAN (9/9 steps PASS, 0 console errors, 0 HTTP 4xx/5xx, 0 broken tokens) |
| 28 Nov 2026 | R64 | `390×844`, `412×915` | `auto_save.fm` (252.3 MB) | PASS (`npm run mobile:gate`: 4.18 / 3.71 median screens, 6/6 first-action, 0 overflow, 0 stacking issues) |
| 1 Dec 2026 | R65 | `390×844`, `1440×900` | `auto_save.fm` (252.3 MB) | CLEAN (`npm run bug:hunt` 11/11 mobile & desktop after Skeptic Check for local-only missing `GEMINI_API_KEY`; `npm run sanity:check` 6/6 tabs PASS, 0 console errors, 0 broken tokens, 0 raw CA/PA leaks) |
| 1 Dec 2026 | R65 (post-Wave 19) | `390×844`, `412×915`, `1440×900` | `auto_save.fm` (252.3 MB) | CLEAN (`npm run bug:hunt` CLEAN on mobile; `npm run sanity:check` PASS; `npm run a11y:audit` 43/43 PASS after fixing BUG-015; `npm run mobile:gate` PASS at 2.36 / 2.13 median screens, 6/6 first-action, 0 overflow, 0 stacking issues; `npm run audit:security` & `npm run licenses:check` PASS) |
| 6 Dec 2026 | R147, R149 (Wave 27) | `390×844`, `412×915`, `448×998` (Pixel 10 Pro XL), `844×390`, `1440×900`, `1920×1080` | `auto_save.fm` (252.3 MB) | CLEAN (`bug:hunt` 30/33 clean across `390×844`, `448×998`, `1440×900` + Skeptic Check for local missing `GEMINI_API_KEY`; `mobile:gate` PASS at **2.56 / 2.28 / 1.98** median screens, 6/6 first-action, 0 overflow, 0 stacking; `ui:audit` PASS 0px/0 `<36px`; `device:matrix` **7/7** clean; `sanity:check` **6/6** clean; `a11y:audit` **43/43** PASS after BUG-016; `offline:check` **29/29** PASS) |
