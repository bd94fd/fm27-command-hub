# Where the big files went (R40)

R40 is about making the biggest files safe to change. This page records who owns
what now, so a new feature lands in one place instead of the middle of a
three-thousand-line component. For the complete, machine-checked map of tabs,
sub-panels, overlays, and API endpoints, see [`docs/app-map.md`](./app-map.md).

## The Analyst workspace

`src/components/AutoSyncWorkspace.tsx` used to be one file with everything in
it. It now hands the presentation to four components, each with its own props
and no hidden state.

| File | Owns |
| --- | --- |
| `src/components/AutoSyncWorkspace.tsx` | State, the chat turn runner, file ingest, decode target, and the wiring between the panels |
| `src/components/analyst/AnalystChatFeed.tsx` | The scrollable conversation: user turns, Analyst replies, collapsible older turns on mobile, the grounded-in chips, latest-turn follow-up buttons, Jump to latest pill and the stop button |
| `src/utils/analystFeedHelpers.ts` | Pure multi-turn feed helpers: latest assistant turn lookup, mobile auto-collapse rules, follow-up scoping, and collapsed plain-text previews |
| `src/components/analyst/AnalystComposer.tsx` | The message box, attach and paste buttons, and the on-device and Fast Sync switches |
| `src/components/analyst/HubOnboardingCard.tsx` | First-entry welcome hero, save-location guide, decode target & Fast Sync controls, and quick-start links |
| `src/components/analyst/HubFinancesPanel.tsx` | The Club Finances panel: cash and runway, the what-if sandboxes, the payroll breakdown and the sponsorship list |
| `src/utils/analystResponse.ts` | Parsing the model answer before anything trusts it (see `docs/type-safety.md`) |
| `src/utils/analystPayload.ts` | Payload diagnostics and pre-flight validation: section sizes, missing core fields, the report the Data Quality tab shows |
| `src/utils/tacticalAnalystContext.ts` | Building the context that is sent to the Analyst |

The rule that keeps it that way: the workspace owns state and passes props
down. A panel does not reach into the workspace, and a new panel gets its own
file under `src/components/analyst/`.

## The app shell

`src/App.tsx` is now a 103-line lazy wrapper that branches between read-only
`SharedReportView` (`?share=`) and the full `src/CommandHubApp.tsx` shell. The
shell chrome lives in `src/components/shell/`, while `CommandHubApp.tsx` owns
top-level campaign state, routing, persistence, and overlay wiring.

| File | Owns |
| --- | --- |
| `src/App.tsx` | 103-line lazy entry wrapper branching `?share=` links to `SharedReportView` and standard sessions to `CommandHubApp.tsx` |
| `src/CommandHubApp.tsx` | Primary React 19 shell: launch URLs, tab/panel routing, persistence wiring, restore, `.fm` import orchestration, Demo Mode, and the render tree |
| `src/hooks/useCampaignState.ts` | The campaign bundle — squad, matches, staff, recruitment lists, header labels, the decoded save and the plan fields — and the three whole-campaign writes |
| `src/hooks/useFmFileIngest.ts` | One drop: the `.fm` save, screenshot or export is read, decoded, cached and published to the screens and the chat |
| `src/hooks/useAnalystDispatch.ts` | One analyst turn end to end: the prompt and its attached files, the app context, the request, the retry and Fast fallback, the parsed answer and the two turns written back |
| `src/hooks/useOverlayState.ts` | Every surface that floats over the workspace, the Back entries they own, the Cmd/Ctrl+K palette shortcut and the "anything open" flag |
| `src/hooks/useAnalystHandoff.ts` | The prompt raised elsewhere and the newest Journey report, held until the workspace takes them |
| `src/hooks/useCampaignSummaries.ts` | The numbers computed from the campaign rather than read from the save: league record, payroll, manual-match count, club and manager name, and the figures the shared report is built from |
| `src/hooks/useLiveGovernance.ts` | The governance and last-match tactic: the save's values straight away, then sharpened from the decoded payload by a deferred import |
| `src/components/shell/AppMainContent.tsx` | The section container under the header: the executive strip, the sync pill, `MobileClubHome`, and one lazy view per section |
| `src/components/shell/AppOverlays.tsx` | All 14 lazy global overlays (More sheet, Share modal, Player/Staff/Scout detail modals, Command Palette, Knowledge Base, Save Library, Calibration Lab, Backup/Clear/Access modals, Replacement drawers) plus `FeedbackToast` |
| `src/components/shell/AppHeader.tsx` | Skip link, brand, desktop 6-tab nav, sticky top 5-tab mobile nav (`Hub · Tactics · Matches · Squad · Transfers`), mobile `DemoModeBanner`, header actions, and hidden file inputs |
| `src/components/shell/ClubBaselineStrip.tsx` | The save receipt: date and file name, the club title, the headline numbers, desktop `DemoModeBanner`, verification card, and governance banner |
| `src/components/shell/MobileClubHome.tsx` | Live mobile club home dashboard surfaced from the header Menu / Home entry |
| `src/components/shell/SaveLibraryDrawer.tsx` | Cached multi-save library drawer for switching, deleting, or importing `.fm` saves |
| `src/components/shell/DemoModeBanner.tsx` | Persistent Sample Club Demo Mode banner rendered in `ClubBaselineStrip` (desktop) and `AppHeader` (mobile) |
| `src/components/shell/BackgroundSyncPill.tsx` | The "still reading your save" pill shown on the other tabs |
| `src/components/shell/backgroundSync.ts` | The `BackgroundSyncStatus` shape shared by the header button and the pill |
| `src/components/MobileSheetFrame.tsx` | The sheet layout: overlay, surface, sticky header, body and footer. It re-exports the trap helpers so existing imports keep working |
| `src/hooks/useModalDialog.ts` | The keyboard contract every modal surface shares: body scroll lock, first focus, Tab trap, Escape, and focus back to the opener (or the section navigation if the opener is gone) |
| `src/utils/focusTrap.ts` | The building blocks underneath it: the focusable query, the reference-counted scroll lock, the Tab wrap and the focus-return anchor |

`AppHeader.tsx` owns the sticky top 5-tab mobile section bar (`Hub · Tactics · Matches · Squad · Transfers`) and `MobileMoreSheet` owns the drawer behind `Menu` (zero bottom tab bar). See [`docs/app-map.md`](./app-map.md) for the complete overlay and sub-panel map.

The same rule applies: a shell component takes props and holds no app state.
The header does not read the save; it is told the counts and the callbacks.

## What moved out of `tacticalAnalystContext.ts`

Payload diagnostics and pre-flight validation are about the payload, not about
building the context, so they now live in `src/utils/analystPayload.ts`. The
dependency runs one way: `analystPayload` imports from `tacticalAnalystContext`,
never the reverse. That keeps the two files free of circular imports.

If you change a payload field, edit `analystPayload.ts`. If you change what the
Analyst is told about the save, edit `tacticalAnalystContext.ts` and check the
row in `docs/data-parity-contract-map.md`.

## Sizes after these passes

| File | Before R40 | Now |
| --- | --- | --- |
| `src/components/AutoSyncWorkspace.tsx` | 3,257 | 2,655 |
| `src/utils/tacticalAnalystContext.ts` | 2,976 | 2,033 |
| `src/utils/analystPayload.ts` | — | 956 |
| `src/components/analyst/*` | — | 757 across four files |
| `src/App.tsx` | 2,296 | 103 (lazy wrapper around `src/CommandHubApp.tsx` and `SharedReportView`) |
| `src/CommandHubApp.tsx` | — | 1,823 (primary app shell) |
| `src/components/shell/*` | — | 1,479 across six files |
| `src/hooks/useAppNavigation.ts` | — | 208 |
| `src/hooks/useSavePersistence.ts` | — | 163 |
| `src/hooks/useShareSummary.ts` | — | 45 |
| `src/utils/saveJourneyTimeline.ts` | — | 58 |
| `src/hooks/useBackupTransfer.ts` | — | 92 |
| `src/hooks/useSquadDeltaUpdates.ts` | — | 54 |
| `src/utils/hydratedLabels.ts` | — | 40 |
| `src/hooks/useFmSaveImport.ts` | — | 205 |
| `src/hooks/useRecruitmentState.ts` | — | 165 |
| `src/utils/recruitmentLists.ts` | — | 77 |
| `src/utils/scoutTargetFromPlayer.ts` | — | 42 |
| `src/utils/saveHistoryPoint.ts` | — | 120 |
| `src/components/player-detail/AttributesTab.tsx` | — | 319 (attributes tab, extracted from `PlayerDetailModal.tsx`) |
| `src/components/player-detail/RolesTab.tsx` | — | 92 (roles and pitch tab) |
| `src/components/player-detail/EngineTab.tsx` | — | 154 (engine and charts tab) |
| `src/utils/pitchFamiliarity.ts` | — | 69 (pitch slot map and familiarity score) |
| `src/components/player-detail/OverviewTab.tsx` | — | 426 (overview tab: KPI strip, verdict, strengths, role fit, DNA) |
| `src/components/player-detail/ContractTab.tsx` | — | 365 (stats and contract tab: production, clauses, season history) |
| `src/utils/playerCardExport.ts` | — | 227 (player card PNG model and canvas drawing) |
| `src/utils/hydrateAvailability.ts` | — | 72 (bans deduplicated by uid, injuries by uid or normalised name) |
| `src/utils/hydrateAnalystContext.ts` | — | 338 (the analyst's save briefing, competition rules and reader warnings) |
| `src/utils/hydratePlayerMerge.ts` | — | 699 (squad matching, stale removal, new signings, and the status/attribute helpers that feed them) |
| `src/utils/hydrateMatchLog.ts` | — | 160 (match log build: save rows, team match stats enrichment, existing-report merge) |
| `src/utils/hydrateStaff.ts` | — | 56 (staff directory rows, neutral attributes, placeholder text) |
| `src/utils/hydrateFinances.ts` | — | 102 (canonical balance, wage summary, financial runway) |
| `src/utils/hydrateExecutiveLabels.ts` | — | 149 (executive strip: save date, next fixture, league record and standing, squad output, tactic headline) |
| `src/utils/saveJourneyReport.ts` | — | 942 (snapshot diff, journey findings, timeline and the AI payload) |
| `src/services/saveCacheDb.ts` | — | 297 (the IndexedDB open, the write transaction, quota eviction and the payload read and write) |
| `src/hooks/useAnalystDispatch.ts` | — | 712 (one analyst turn: context, request, retries, fallback, parse, write back) |
| `src/hooks/useFmFileIngest.ts` | — | 425 (the file intake: read, decode, cache, publish) |
| `src/utils/imageCompression.ts` | — | 76 (shrink a screenshot before it is sent) |
| `src/utils/playerDetailFormat.ts` | — | 52 |
| `src/utils/campaignState.ts` | — | 157 (the campaign shape, the opening and cleared states, the stored-snapshot and backup rules, and the persisted snapshot) |
| `src/hooks/useCampaignState.ts` | — | 189 (the campaign state owner) |
| `src/hooks/useOverlayState.ts` | — | 106 (overlay flags, their Back entries, the palette shortcut and the open flag) |
| `src/hooks/useAnalystHandoff.ts` | — | 46 (pending analyst prompt and the newest Journey report) |
| `src/hooks/useCampaignSummaries.ts` | — | 73 (league record, payroll, manual-match count, club and manager name, report figures) |
| `src/hooks/useLiveGovernance.ts` | — | 79 (governance and last-match tactic, save values then the decoded sharpening) |
| `src/hooks/useClearAllData.ts` | — | 84 (the two-press clear: arming, the wipe, the caches and the chat history) |

## Still large, and next in line

| File | Lines | Why it is still one file | Plan |
| --- | --- | --- | --- |
| `src/CommandHubApp.tsx` | 1,823 | Primary app shell extracted behind the 103-line `src/App.tsx` lazy wrapper; coordinates campaign state, URL/panel routing, persistence, Save Library, Demo Mode, and overlays | Kept modular via hooks in `src/hooks/` and shell chrome in `src/components/shell/` |
| `src/components/AutoSyncWorkspace.tsx` | 1,736 | The analyst workspace: the chat feed state, the browse views per tab and the panel wiring | Nothing large left; the remaining size is the per-tab markup |
| `src/components/PlayerDetailModal.tsx` | 608 | The sheet chrome, the derived model, the tab bar and the shortlist action | Nothing left to split; the five panels and the PNG export are out |
| `src/utils/fmSaveHydrator.ts` | 634 | Decoder output to UI records: availability, squad merge, match log, labels, staff, finances, governance and the payload it hands on | Nothing left to split; the hydrator now delegates every build to its own module |
| `src/services/saveCache.ts` | 648 | The public cache API: keys, the compact history point, snapshot history, stats and the clear-all; the IndexedDB plumbing is out, and the journey report lives in `src/utils/saveJourneyReport.ts` | Nothing left to split; the payload storage and its eviction now sit in `src/services/saveCacheDb.ts` |

`src/App.tsx` changes most often after the workspace, so it was the next target.
Ten passes have taken the chrome, the section routing, the save persistence, the
backup and squad-delta handlers, the `.fm` import pipeline, the tab workspace,
the overlays, the recruitment domain, the campaign state and the chat, overlay,
summary, governance and reset state out
of it. What is left above every tab is one line of state per field and the props
that join the shell to the workspace, so the next target is the workspace.
The others are split as they are touched, not for their own sake.

## Where the App logic lives now

| Concern | Owner |
| --- | --- |
| Active tab, hub panel, tactics panel, recent views, URL and Back behaviour | `src/hooks/useAppNavigation.ts` |
| The tab workspace markup, the executive strip and the per-section lazy views | `src/components/shell/AppMainContent.tsx` |
| All 14 global overlays (More sheet, Share modal, detail modals, Command Palette, Save Library, KB, Calibration Lab, confirmation modals, replacement drawers) and toast | `src/components/shell/AppOverlays.tsx` |
| Cold-start restore, IndexedDB recency check, debounced auto-save, reset pause/cancel | `src/hooks/useSavePersistence.ts` |
| `?share=` token, decoded share summary, leaving the shared view | `src/hooks/useShareSummary.ts` |
| Which two saves a Journey report compares | `src/utils/saveJourneyTimeline.ts` |
| Overlay Back entries for the More sheet, knowledge base and calibration lab | `src/hooks/useOverlayState.ts`, on `src/hooks/useHistoryNavigation.ts` |
| Overlay flags, the Cmd/Ctrl+K palette shortcut and "anything open" | `src/hooks/useOverlayState.ts` |
| The pending analyst prompt and the newest Journey report | `src/hooks/useAnalystHandoff.ts` |
| League record, payroll, manual-match count, club and manager name, report figures | `src/hooks/useCampaignSummaries.ts` |
| Governance and last-match tactic, save values first then decoded | `src/hooks/useLiveGovernance.ts` |
| The two-press clear of stored state, caches and chat history | `src/hooks/useClearAllData.ts` |
| Campaign backup out and back in, and the backup file name | `src/hooks/useBackupTransfer.ts` |
| Parsed squad merges and Analyst player write-back | `src/hooks/useSquadDeltaUpdates.ts` |
| Which header labels an interim checkpoint may write | `src/utils/hydratedLabels.ts` |
| Turning a decoded `.fm` payload into app state, interim pass and final pass | `src/hooks/useFmSaveImport.ts` |
| Recruitment cases, shortlists and tracked scout targets, and the handlers that change them | `src/hooks/useRecruitmentState.ts` |
| Which fields a Journey snapshot keeps from one save | `src/utils/saveHistoryPoint.ts` |
| The campaign bundle and its three whole-campaign writes: restore a stored snapshot, restore a backup, clear everything | `src/hooks/useCampaignState.ts` |
| The campaign shape, the opening and cleared states, and the rule for each field a stored snapshot may or may not replace | `src/utils/campaignState.ts` |
