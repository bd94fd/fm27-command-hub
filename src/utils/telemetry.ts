/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Optional third-party client telemetry (Sentry error tracking & cookieless,
 * tab-scoped sessionStorage PostHog analytics). Both SDKs are dynamically imported only when
 * their public VITE_* environment variables are configured and usage signals
 * are enabled, keeping unconfigured or opted-out sessions at zero runtime
 * overhead and zero network calls.
 */

import { isShareLinkSession } from '../hooks/useShareSummary';
import type {
  normalizeErrorDetails as NormalizeErrorDetailsFn,
  redactSensitiveText as RedactSensitiveTextFn,
  sanitizeErrorContext as SanitizeErrorContextFn,
} from './errorRedaction';
import { createLazySubscription } from './preferenceChannel';
import { normalizeSentryRelease } from './sentryRelease';
import {
  clearTabAnalyticsStorage,
  getCurrentUsageSection,
  isUsageSignalsEnabled,
  registerUsageSignalTelemetrySink,
  subscribeUsageSignalsPreference,
  USAGE_QUEUE_LIMIT,
} from './usageSignals';
import type {
  AiFailureReason,
  AnalyticsEventName,
  AnalyticsEventProperties,
  ClientErrorKindValue,
  isAllowListedAnalyticsEvent as IsAllowListedAnalyticsEventFn,
  sanitizeAnalyticsProperties as SanitizeAnalyticsPropertiesFn,
} from './telemetryCatalog';

export { normalizeSentryRelease };
export type {
  ActionRadarDomainValue,
  ActionRadarPanelControlValue,
  ActionRadarSurfaceValue,
  ActionRadarTargetTabValue,
  ActionRadarTierFilterValue,
  ActionRadarTierValue,
  AgentQuoteDealTypeValue,
  AgentQuoteInterestValue,
  AiFailureReason,
  AnalystHandoffSurfaceValue,
  AnalystPromptSourceValue,
  AnalyticsEventName,
  AnalyticsEventProperties,
  AnalyticsEventSchema,
  AnalyticsPropertyRule,
  BestXiLabActionValue,
  BestXiViewModeTelemetryValue,
  BulkSelectionActionValue,
  BulkSelectionSurfaceValue,
  CalibrationDiagnosticKindValue,
  CalibrationDictionaryImportOutcomeValue,
  CalibrationDictionaryMutationActionValue,
  CalibrationDictionaryRuleKindValue,
  CalibrationLabTabValue,
  CalibrationRuleKindValue,
  CalibrationRuleProvenanceValue,
  ClientErrorKindValue,
  ClientRuntimeErrorSourceValue,
  CommandPaletteCategoryValue,
  CommandPaletteDestinationOverrideValue,
  CommandPaletteInputMethodValue,
  CompareAnalystHandoffSurfaceValue,
  CompareSheetSurfaceValue,
  CompareThirdSlotActionValue,
  CompareViewSurfaceValue,
  CompareViewTabValue,
  ConquestDexControlValue,
  ConquestDexFilterActionValue,
  ConquestDexFilterSourceValue,
  ConquestDexOpponentStatusValue,
  ConquestDexSortKeyValue,
  ConquestDexStatusFilterValue,
  ContractExpiryActionValue,
  ContractExpiryFilterControlValue,
  ContractExpiryKindFilterValue,
  ContractExpirySortKeyValue,
  ContractExpiryUrgencyValue,
  CrashBoundaryModeValue,
  CrashRecoveryActionValue,
  DetailEntitySwitchKindValue,
  DetailEntitySwitchMethodValue,
  EntityDetailModalKindValue,
  FormationPresetShapeValue,
  FullSyncCtaSourceValue,
  HubPanelValue,
  InlineErrorBannerActionValue,
  InlineErrorBannerSurfaceValue,
  JobMarketFilterControlValue,
  JobMarketFilterValue,
  JobMarketRealismTierValue,
  JobMarketSelectionSurfaceValue,
  JobMarketSortKeyValue,
  JourneyDiffCtaSourceValue,
  KnowledgeBaseCategoryFilterValue,
  KnowledgeBaseFilterControlValue,
  KnowledgeBaseFilterTabValue,
  KnowledgeBaseRolePhaseFilterValue,
  KnowledgeBaseRolePositionGroupFilterValue,
  KnowledgeBaseStatusFilterValue,
  KnowledgeBaseTabSourceValue,
  KnowledgeBaseTabValue,
  KnowledgeBaseTierFilterValue,
  LeagueMatchEvidenceActionValue,
  LeagueMatchEvidenceClubRoleValue,
  LeagueMatchEvidenceFilterValue,
  LeagueMatchEvidenceSourceValue,
  LeaguePlayerLeadersDrilldownSourceValue,
  LeaguePlayerLeadersDrilldownSurfaceValue,
  LeaguePlayerLeadersFilterControlValue,
  LeaguePlayerLeadersMetricValue,
  LeaguePlayerLeadersPositionValue,
  LeaguePlayerLeadersScopeValue,
  LeagueTrajectoryChartActionValue,
  LeagueTrajectoryChartInputMethodValue,
  LeagueTrajectoryChartModeValue,
  LoanStrategyDrilldownSourceValue,
  ManagerFingerprintAxisTelemetryValue,
  MatchLogCompetitionFilterValue,
  MatchLogDrawerSurfaceValue,
  MatchLogDrawerValue,
  MatchLogFilterControlValue,
  MatchLogFilterSurfaceValue,
  MatchLogSeasonScopeValue,
  MatchLogVenueFilterValue,
  MatchXgMomentumControlValue,
  MatchXgMomentumPaginationActionValue,
  MentoringPlanEditActionValue,
  MobileMoreItemGroupValue,
  MobileMoreItemIdValue,
  ModalDismissMethodValue,
  OutputPizzaBaselineTelemetryValue,
  OutputPizzaDomainTelemetryValue,
  PersonalPlaybookEditorModeValue,
  PersonalPlaybookSourceValue,
  PlayerChartInspectActionValue,
  PlayerChartKindValue,
  PlayerChartSliceCategoryValue,
  PlayerDetailAttrFilterGroupValue,
  PlayerDetailCompareModeValue,
  PlayerDetailQuickActionSurfaceValue,
  PlayerDetailQuickActionValue,
  PlayerDetailRoleFitPhaseValue,
  PlayerDetailTabValue,
  PlayVsInstructionsHandoffStatusValue,
  PlayVsInstructionsHandoffTargetValue,
  PositionalDepthItemKindValue,
  PositionalDepthNeedStatusValue,
  QueryLengthBucketValue,
  RelegatedRaidsActionValue,
  RivalSquadActionValue,
  RivalSquadFilterControlValue,
  RivalSquadPositionGroupValue,
  RoleWeightEditorSourceValue,
  RoleWeightImportFailureReasonValue,
  RoleWeightImportSourceValue,
  RoleWeightPhaseValue,
  RoleWeightResetScopeValue,
  ScoutDossierTabValue,
  SeasonRecapChartActionValue,
  SeasonRecapChartInputMethodValue,
  SeasonRecapChartKindValue,
  SeasonRecapGradeFilterValue,
  SeasonRecapGradesControlValue,
  SeasonRecapPositionFilterValue,
  SeasonRecapSortKeyValue,
  SeasonRecapTabSourceValue,
  SeasonRecapTabValue,
  SeasonRecapTurningPointsActionValue,
  SetPieceAuditLoadModeValue,
  SetPieceCategoryTelemetryValue,
  SetPieceFmfExportStageValue,
  SetPieceFmfImportFailureReasonValue,
  SetPieceFmfScopeValue,
  SetPieceRoutineFieldGroupValue,
  SetPieceThrowInStyleValue,
  SetPieceThrowInThirdValue,
  ShortlistControlValue,
  ShortlistListScopeValue,
  ShortlistMarketLensSourceValue,
  ShortlistMarketLensValue,
  ShortlistNearMissActionValue,
  ShortlistRealismFilterKindValue,
  ShortlistRealismFilterValue,
  ShortlistRealismSurfaceValue,
  ShortlistRelaxKindValue,
  ShortlistSortKeyValue,
  ShortlistTierFilterValue,
  SimilarReplacementActionValue,
  SimilarReplacementsFilterValue,
  SquadAdviceActionValue,
  SquadAdviceFilterControlValue,
  SquadAdviceSortKeyValue,
  SquadAdviceVerdictValue,
  SquadListAvailabilityFilterValue,
  SquadListColumnsActionValue,
  SquadListControlValue,
  SquadListDisplayModeValue,
  SquadListFilterControlValue,
  SquadListPositionGroupValue,
  SquadListPresetValue,
  SquadListSortCategoryValue,
  SquadListStatusFilterValue,
  SquadListUnitBucketValue,
  SquadMedicalCardValue,
  SquadMedicalScopeValue,
  SquadPlannerControlValue,
  SquadPlannerScopeValue,
  SquadProgressionControlValue,
  SquadProgressionDirectionValue,
  SquadScatterBenchmarkModeValue,
  SquadScatterControlValue,
  SquadScatterMetricGroupValue,
  SquadScatterPresetValue,
  SquadScatterTargetKindValue,
  SquadScatterViewModeValue,
  StaffAuditActionValue,
  StaffAuditSurfaceValue,
  StaffDirectoryViewValue,
  StaffHireAffinityFilterValue,
  StaffHireAvailabilityFilterValue,
  StaffHireFilterControlValue,
  StaffHireMinStarsFilterValue,
  StaffHireRoleFilterValue,
  StaffHireUnitFilterValue,
  TacticsBlueprintActionValue,
  TacticsBlueprintPhaseValue,
  TacticsCoverSheetActionValue,
  TacticsExportSurfaceValue,
  TacticsFitViewValue,
  TacticsPresetInstructionPhaseValue,
  TacticsPresetInstructionsActionValue,
  TacticsSandboxDiscardSourceValue,
  TrainingAuditFilterControlValue,
  TrainingAuditUnitFilterValue,
  TransferDecisionActionQueueValue,
  TransferDecisionActionValue,
  TransferDecisionQueueValue,
  TransferPlanMoveKindValue,
  TransferPlanPositionGroupValue,
  WindowPlanBudgetStatusValue,
  WindowPlanExitToggleActionValue,
  WindowPlanExitToggleScopeValue,
  WindowPlanPositionBucketValue,
  WorkspaceSubtabValue,
  WorkspaceSubtabWorkspaceValue,
  YouthIntakeRadarPositionValue,
  YouthIntakeRadarScopeValue,
  YouthIntakeRadarTriggerValue,
} from './telemetryCatalog';

export const DEFAULT_POSTHOG_HOST = 'https://eu.i.posthog.com';
export const SENTRY_QUEUE_LIMIT = 10;

const DEFAULT_CLIENT_APP_VERSION =
  normalizeSentryRelease(
    (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env
      ?.VITE_APP_VERSION,
  ) ?? '1.0.0';

/**
 * Classifies an AI request error into a safe allow-listed reason enum and
 * numeric HTTP status code without ever returning raw error text.
 */
export function classifyAiFailure(err: unknown): { reason: AiFailureReason; httpStatus: number } {
  if (err && typeof err === 'object') {
    const candidate = err as { status?: unknown; kind?: unknown; isHtml?: unknown };
    const status =
      typeof candidate.status === 'number' &&
      Number.isInteger(candidate.status) &&
      candidate.status >= 0 &&
      candidate.status <= 599
        ? candidate.status
        : 0;
    if (status === 404) return { reason: 'endpoint_not_found', httpStatus: 404 };
    if (status === 429) return { reason: 'rate_limit', httpStatus: 429 };
    if (status === 408 || status === 504) return { reason: 'timeout', httpStatus: status };
    if (status >= 500) return { reason: 'server_error', httpStatus: status };
    if (candidate.kind === 'network' || (status === 0 && candidate.kind !== 'non-json')) {
      return { reason: 'network', httpStatus: 0 };
    }
    if (candidate.kind === 'non-json' || candidate.isHtml === true) {
      return { reason: 'non_json', httpStatus: status };
    }
    if (status > 0) return { reason: 'http_error', httpStatus: status };
  }
  return { reason: 'unknown', httpStatus: 0 };
}

const CHUNK_LOAD_ERROR_PATTERN =
  /dynamically imported module|chunkloaderror|importing a module script failed|loading (?:css )?chunk\b|unable to preload css/i;

/**
 * Classifies an unknown client error into a strict allow-listed `error_kind`
 * enum without ever returning raw error text, stack traces, or filenames.
 */
export function classifyClientErrorKind(
  error: unknown,
  options?: { fromErrorBoundary?: boolean },
): ClientErrorKindValue {
  const e =
    error && typeof error === 'object' ? (error as { name?: unknown; message?: unknown }) : null;
  const text =
    typeof error === 'string'
      ? error
      : `${typeof e?.name === 'string' ? e.name : ''} ${typeof e?.message === 'string' ? e.message : ''}`;
  if (CHUNK_LOAD_ERROR_PATTERN.test(text)) return 'chunk_load_error';
  return options?.fromErrorBoundary ? 'react_render_error' : 'runtime_error';
}

export interface TelemetryConfig {
  sentryDsn?: string;
  sentryEnvironment?: string;
  sentryRelease?: string;
  posthogKey?: string;
  posthogHost?: string;
}

export interface SentryInitOptions {
  dsn: string;
  environment?: string;
  release?: string;
  sendDefaultPii?: boolean;
  tracesSampleRate?: number;
  ignoreErrors?: Array<string | RegExp>;
  beforeSend?: <T>(event: T) => T | null;
  beforeSendTransaction?: <T>(event: T) => T | null;
  beforeSendSpan?: <T>(span: T) => T;
}

export interface SentryCaptureContext {
  tags?: Record<string, string>;
  extra?: Record<string, unknown>;
}

export interface CaptureExceptionContext {
  scope?: string;
  tab?: string;
  mode?: string;
  component?: string;
  componentStack?: string;
  transport?: string;
  stage?: string;
  fileType?: string;
  [key: string]: unknown;
}

export interface SentryClientHandleLike {
  getOptions?: () => { enabled?: boolean };
}

export interface SentryModuleLike {
  init: (options: SentryInitOptions) => unknown;
  captureException?: (exception: unknown, context?: SentryCaptureContext) => unknown;
  getClient?: () => SentryClientHandleLike | undefined;
}

export interface PostHogEventLike {
  event?: string;
  properties?: Record<string, unknown>;
}

export interface PostHogInitOptions {
  api_host: string;
  autocapture: boolean;
  capture_pageview: boolean;
  capture_pageleave: boolean;
  capture_performance?: boolean;
  enable_heatmaps: boolean;
  disable_session_recording: boolean;
  disable_external_dependency_loading?: boolean;
  advanced_disable_flags?: boolean;
  advanced_disable_feature_flags?: boolean;
  advanced_disable_decide?: boolean;
  persistence: 'sessionStorage';
  person_profiles: 'never';
  capture_exceptions: boolean;
  property_denylist?: string[];
  before_send?: <T extends PostHogEventLike>(event: T) => T | null;
}

export interface PostHogClientLike {
  init: (apiKey: string, options?: PostHogInitOptions) => unknown;
  capture?: (event: string, properties?: Record<string, unknown>) => unknown;
  opt_out_capturing?: () => unknown;
  opt_in_capturing?: () => unknown;
}

export interface TelemetryLoaders {
  loadSentry?: () => Promise<SentryModuleLike>;
  loadPostHog?: () => Promise<PostHogClientLike>;
}

export interface TelemetryInitResult {
  sentry: boolean;
  posthog: boolean;
}

interface QueuedTelemetryEvent {
  event: string;
  properties?: Record<string, unknown>;
}

interface QueuedSentryException {
  error: unknown;
  context?: CaptureExceptionContext;
  activeTab: string | null;
}

interface SanitizedSentryPayload {
  error: Error;
  context?: SentryCaptureContext;
}

let sentryInitialized = false;
let sentryInitializing = false;
let sentryUnavailable = false;
let sentryClient: SentryModuleLike | null = null;
let sentryActiveClient: SentryClientHandleLike | null = null;
let posthogInitialized = false;
let posthogInitializing = false;
let posthogUnavailable = false;
let posthogClient: PostHogClientLike | null = null;
let errorRedactionApi: {
  normalizeErrorDetails: typeof NormalizeErrorDetailsFn;
  redactSensitiveText: typeof RedactSensitiveTextFn;
  sanitizeErrorContext: typeof SanitizeErrorContextFn;
} | null = null;
let telemetryCatalogApi: {
  isAllowListedAnalyticsEvent: typeof IsAllowListedAnalyticsEventFn;
  sanitizeAnalyticsProperties: typeof SanitizeAnalyticsPropertiesFn;
} | null = null;
const SINGLETON_TAB_LIFECYCLE_EVENTS: ReadonlySet<AnalyticsEventName> = new Set([
  'pwa_app_installed',
]);
const emittedSingletonEvents = new Set<AnalyticsEventName>();
const telemetryTestResetHooks = new Set<() => void>();
let queuedEvents: QueuedTelemetryEvent[] = [];
let queuedExceptions: QueuedSentryException[] = [];
let pendingSentryInit: (() => void) | null = null;
let pendingPostHogInit: (() => void) | null = null;
let unregisterUsageSignalBridge: (() => void) | null = null;

function pushBounded<T>(queue: T[], item: T, limit: number): void {
  queue.push(item);
  if (queue.length > limit) queue.splice(0, queue.length - limit);
}

function isTelemetryBlocked(): boolean {
  return !isUsageSignalsEnabled() || isShareLinkSession();
}

function buildSanitizedSentryPayload(
  error: unknown,
  context?: CaptureExceptionContext,
  capturedTab?: string | null,
): SanitizedSentryPayload | null {
  const redaction = errorRedactionApi;
  if (!redaction) return null;
  const details = redaction.normalizeErrorDetails(error);
  const sanitizedError = new Error(details.message);
  sanitizedError.name = details.name;
  if (details.stack) sanitizedError.stack = details.stack;
  else delete sanitizedError.stack;

  const safeContext = redaction.sanitizeErrorContext(context);
  const tags: Record<string, string> = {};
  for (const [key, value] of Object.entries(safeContext)) {
    if (value !== null && value !== undefined) tags[key] = String(value);
  }
  const hasCallerTab = Object.keys(tags).some((key) => key.toLowerCase() === 'tab');
  if (!hasCallerTab) {
    const activeTab = capturedTab !== undefined ? capturedTab : getCurrentUsageSection();
    if (activeTab) {
      tags.tab = activeTab;
    }
  }

  const redactedStack =
    context && typeof context.componentStack === 'string'
      ? redaction.redactSensitiveText(context.componentStack, 4000).trim()
      : '';
  const extra = redactedStack ? { componentStack: redactedStack } : undefined;
  const hasTags = Object.keys(tags).length > 0;
  return {
    error: sanitizedError,
    context:
      hasTags || extra ? { ...(hasTags ? { tags } : {}), ...(extra ? { extra } : {}) } : undefined,
  };
}

function drainQueue<T>(items: T[], send: (item: T) => void, onOptOut: () => void): void {
  for (const item of items) {
    if (isTelemetryBlocked()) {
      onOptOut();
      return;
    }
    try {
      send(item);
    } catch {
      // A single failing telemetry call must not block later items or init.
    }
  }
}

function flushQueuedExceptions(): void {
  const send = sentryClient?.captureException;
  if (!sentryInitialized || !send || !errorRedactionApi || queuedExceptions.length === 0) return;
  const pending = queuedExceptions;
  queuedExceptions = [];
  drainQueue(
    pending,
    (item) => {
      const payload = buildSanitizedSentryPayload(item.error, item.context, item.activeTab);
      if (payload) send(payload.error, payload.context);
    },
    () => {
      queuedExceptions = [];
    },
  );
}

function emitPostHogEvent(event: string, properties?: Record<string, unknown>): void {
  const send = posthogClient?.capture;
  const catalog = telemetryCatalogApi;
  if (!send || !catalog || !catalog.isAllowListedAnalyticsEvent(event)) return;
  const isSingleton = SINGLETON_TAB_LIFECYCLE_EVENTS.has(event as AnalyticsEventName);
  if (isSingleton && emittedSingletonEvents.has(event as AnalyticsEventName)) return;
  send(event, catalog.sanitizeAnalyticsProperties(event, properties));
  if (isSingleton) emittedSingletonEvents.add(event as AnalyticsEventName);
}

function flushQueuedEvents(): void {
  if (
    !posthogInitialized ||
    !posthogClient?.capture ||
    !telemetryCatalogApi ||
    !queuedEvents.length
  )
    return;
  const pending = queuedEvents;
  queuedEvents = [];
  drainQueue(
    pending,
    (item) => emitPostHogEvent(item.event, item.properties),
    () => {
      queuedEvents = [];
    },
  );
}

function setActiveSentryClientEnabled(enabled: boolean): void {
  try {
    const opts = (sentryClient?.getClient?.() ?? sentryActiveClient)?.getOptions?.();
    if (opts) opts.enabled = enabled;
  } catch {
    // Sentry client toggle must never interrupt the user's preference change.
  }
}

function syncPrivacyPreference(): void {
  if (isTelemetryBlocked()) {
    queuedEvents = [];
    queuedExceptions = [];
    setActiveSentryClientEnabled(false);
    try {
      posthogClient?.opt_out_capturing?.();
    } catch {
      // Opt-out sync must never interrupt the user's preference change.
    }
    clearTabAnalyticsStorage();
    return;
  }

  if (sentryInitialized && sentryClient) {
    setActiveSentryClientEnabled(true);
  } else {
    pendingSentryInit?.();
  }
  if (posthogInitialized && posthogClient) {
    try {
      posthogClient.opt_in_capturing?.();
    } catch {
      // Opt-in sync must never interrupt the user's preference change.
    }
    return;
  }
  pendingPostHogInit?.();
}

const preferenceSubscription = createLazySubscription(() =>
  subscribeUsageSignalsPreference(() => {
    syncPrivacyPreference();
  }),
);

/**
 * Bridge first-party usage signals (`section_view` / `feature_open`) into the
 * PostHog event stream via a one-way registered sink, avoiding a circular
 * import between `telemetry.ts` and `usageSignals.ts`.
 */
export function installUsageSignalTelemetryBridge(): () => void {
  if (!unregisterUsageSignalBridge) {
    unregisterUsageSignalBridge = registerUsageSignalTelemetrySink((event, properties) => {
      if (event === 'section_viewed' && properties.section) {
        captureEvent('section_viewed', {
          section: properties.section,
          app_version: properties.app_version,
        });
      } else if (event === 'feature_opened' && properties.feature) {
        captureEvent('feature_opened', {
          feature: properties.feature,
          ...(properties.transport ? { transport: properties.transport } : {}),
          app_version: properties.app_version,
        });
      }
    });
  }
  return () => {
    unregisterUsageSignalBridge?.();
    unregisterUsageSignalBridge = null;
  };
}

/**
 * Capture a sanitized client exception in Sentry. Gated on
 * `isUsageSignalsEnabled()`, buffers up to SENTRY_QUEUE_LIMIT exceptions in
 * memory while deferred Sentry initialization completes, and discards buffered
 * items immediately on opt-out or when Sentry is unconfigured.
 */
export function captureException(error: unknown, context?: CaptureExceptionContext): void {
  if (isTelemetryBlocked()) return;
  if (!sentryInitialized || !errorRedactionApi) {
    if (sentryUnavailable) return;
    preferenceSubscription.ensure();
    pushBounded(
      queuedExceptions,
      { error, context, activeTab: getCurrentUsageSection() },
      SENTRY_QUEUE_LIMIT,
    );
    return;
  }
  if (!sentryClient?.captureException) return;
  try {
    const payload = buildSanitizedSentryPayload(error, context);
    if (payload) {
      sentryClient.captureException(payload.error, payload.context);
    }
  } catch {
    // Error reporting must never interrupt error boundary recovery or file import fallbacks.
  }
}

export function captureEvent<E extends AnalyticsEventName>(
  event: E,
  properties?: AnalyticsEventProperties[E],
): void {
  if (isTelemetryBlocked()) return;
  const isSingleton = SINGLETON_TAB_LIFECYCLE_EVENTS.has(event);
  if (isSingleton && emittedSingletonEvents.has(event)) return;
  const rawProperties: Record<string, unknown> = {
    app_version: DEFAULT_CLIENT_APP_VERSION,
    ...(properties && typeof properties === 'object' ? properties : undefined),
  };
  if (rawProperties.app_version === undefined) {
    rawProperties.app_version = DEFAULT_CLIENT_APP_VERSION;
  }
  if (!posthogInitialized || !telemetryCatalogApi) {
    if (posthogUnavailable) return;
    if (isSingleton && queuedEvents.some((item) => item.event === event)) return;
    preferenceSubscription.ensure();
    pushBounded(queuedEvents, { event, properties: rawProperties }, USAGE_QUEUE_LIMIT);
    return;
  }
  try {
    emitPostHogEvent(event, rawProperties);
  } catch {
    // Analytics must never interrupt the user's action.
  }
}

export interface WorkflowFailureEventSpec<E extends AnalyticsEventName = AnalyticsEventName> {
  name: E;
  properties?: AnalyticsEventProperties[E];
}

export interface ReportWorkflowFailureOptions<E extends AnalyticsEventName = AnalyticsEventName> {
  scope: string;
  stage: string;
  error?: unknown;
  message?: string;
  context?: Omit<CaptureExceptionContext, 'scope' | 'stage'>;
  event?: WorkflowFailureEventSpec<E>;
  captureExceptionFn?: typeof captureException;
  captureEventFn?: typeof captureEvent;
}

/**
 * Shared privacy-safe workflow error-reporting helper on top of
 * `captureException` and `captureEvent`. Accepts either a caught error or a
 * synthetic failure descriptor (for boolean-return storage/export adapters)
 * with explicit `scope` and `stage` tags. Respects usage-signal opt-out,
 * share-link suppression, and `errorRedaction.ts` sanitization, and never
 * throws or blocks UI recovery.
 */
export function reportWorkflowFailure<E extends AnalyticsEventName = AnalyticsEventName>({
  scope,
  stage,
  error,
  message,
  context,
  event,
  captureExceptionFn = captureException,
  captureEventFn = captureEvent,
}: ReportWorkflowFailureOptions<E>): void {
  const usingDefaultExceptionSink = captureExceptionFn === captureException;
  const usingDefaultEventSink = captureEventFn === captureEvent;
  const privacyBlocked = isTelemetryBlocked();
  if (!usingDefaultExceptionSink || !privacyBlocked) {
    try {
      const exception =
        error !== undefined ? error : new Error(message || `${scope} failed (${stage})`);
      captureExceptionFn(exception, { ...context, scope, stage });
    } catch {
      // Error reporting must never throw or block UI recovery.
    }
  }
  if (!event) return;
  if (usingDefaultEventSink && privacyBlocked) return;
  try {
    captureEventFn(event.name, event.properties);
  } catch {
    // Analytics must never throw or block UI recovery.
  }
}

export function reportStorageWriteFailure(
  store: AnalyticsEventProperties['storage_write_failed']['store'],
  stage: string,
  operation: AnalyticsEventProperties['storage_write_failed']['operation'],
  options?: { scope?: string; message?: string; error?: unknown },
): void {
  reportWorkflowFailure({
    scope: options?.scope ?? `${store}.storage`,
    stage,
    error: options?.error,
    message: options?.message ?? `${store} ${stage} failed in browser storage`,
    event: {
      name: 'storage_write_failed',
      properties: { store, operation },
    },
  });
}

export type TrackedReportExportOutcome =
  { ok: true } | { ok: false; stage: 'prepare' | 'download' | 'render' };

export interface TrackedReportExportOptions {
  reportKind: AnalyticsEventProperties['report_exported']['report_kind'];
  format: AnalyticsEventProperties['report_exported']['format'];
  scope: string;
  failureStage: Extract<
    NonNullable<AnalyticsEventProperties['report_export_failed']['stage']>,
    'download' | 'render'
  >;
  prepareStage?: Extract<
    NonNullable<AnalyticsEventProperties['report_export_failed']['stage']>,
    'prepare'
  >;
  message?: string;
  prepareMessage?: string;
}

export function runTrackedReportExport(
  options: TrackedReportExportOptions,
  execute: () => boolean,
): TrackedReportExportOutcome;
export function runTrackedReportExport(
  options: TrackedReportExportOptions,
  execute: () => Promise<boolean>,
): Promise<TrackedReportExportOutcome>;
export function runTrackedReportExport(
  options: TrackedReportExportOptions,
  execute: () => boolean | Promise<boolean>,
): TrackedReportExportOutcome | Promise<TrackedReportExportOutcome> {
  const {
    reportKind,
    format,
    scope,
    failureStage,
    prepareStage = 'prepare',
    message = `${reportKind} ${format} export failed (${failureStage})`,
    prepareMessage = `${reportKind} ${format} export failed (${prepareStage})`,
  } = options;

  const fail = (
    stage: 'prepare' | 'download' | 'render',
    msg: string,
    error?: unknown,
  ): TrackedReportExportOutcome => {
    reportWorkflowFailure({
      scope,
      stage,
      ...(error !== undefined ? { error } : {}),
      message: msg,
      context: { fileType: format },
      event: {
        name: 'report_export_failed',
        properties: { report_kind: reportKind, format, stage },
      },
    });
    return { ok: false, stage };
  };

  const finalize = (succeeded: boolean): TrackedReportExportOutcome => {
    if (succeeded) {
      captureEvent('report_exported', { report_kind: reportKind, format });
      return { ok: true };
    }
    return fail(failureStage, message);
  };

  const handleThrown = (error: unknown): TrackedReportExportOutcome =>
    fail(prepareStage, prepareMessage, error);

  try {
    const result = execute();
    if (result && typeof (result as Promise<boolean>).then === 'function') {
      return (result as Promise<boolean>).then(finalize, handleThrown);
    }
    return finalize(Boolean(result));
  } catch (error) {
    return handleThrown(error);
  }
}

export function normalizeEnvValue(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function resolveSentryTracesSampleRate(environment?: string): number {
  return environment === 'production' ? 0.1 : 1.0;
}

const POSTHOG_COOKIELESS_INIT_DEFAULTS = {
  autocapture: false,
  capture_pageview: false,
  capture_pageleave: false,
  persistence: 'sessionStorage',
  person_profiles: 'never',
} as const;

export async function initTelemetry(
  config: TelemetryConfig,
  loaders: TelemetryLoaders,
): Promise<TelemetryInitResult> {
  const dsn = normalizeEnvValue(config.sentryDsn);
  const key = normalizeEnvValue(config.posthogKey);
  if (!dsn) {
    sentryUnavailable = true;
    queuedExceptions = [];
  }
  if (!key) {
    posthogUnavailable = true;
    queuedEvents = [];
  }
  const canStartSentry = Boolean(
    dsn && loaders.loadSentry && !sentryInitialized && !sentryInitializing,
  );
  const canStartPostHog = Boolean(
    key && loaders.loadPostHog && !posthogInitialized && !posthogInitializing,
  );
  if (!canStartSentry && !canStartPostHog) {
    return { sentry: false, posthog: false };
  }

  preferenceSubscription.ensure();
  const blocked = isTelemetryBlocked();
  let sentryPromise: Promise<SentryModuleLike> | undefined;
  let posthogPromise: Promise<PostHogClientLike> | undefined;

  const startLoader = <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return fn();
    } catch (err) {
      return Promise.reject(err);
    }
  };

  if (canStartSentry) {
    if (blocked) {
      queuedExceptions = [];
      pendingSentryInit = () => void initTelemetry(config, { loadSentry: loaders.loadSentry });
    } else {
      sentryInitializing = true;
      sentryPromise = startLoader(loaders.loadSentry!);
    }
  }
  if (canStartPostHog) {
    if (blocked) {
      queuedEvents = [];
      clearTabAnalyticsStorage();
      pendingPostHogInit = () => void initTelemetry(config, { loadPostHog: loaders.loadPostHog });
    } else {
      posthogInitializing = true;
      posthogPromise = startLoader(loaders.loadPostHog!);
    }
  }
  if (!sentryPromise && !posthogPromise) {
    return { sentry: false, posthog: false };
  }

  let runtimeMod: typeof import('./telemetryInitRuntime');
  try {
    runtimeMod = await import('./telemetryInitRuntime');
  } catch {
    if (sentryPromise) {
      queuedExceptions = [];
      sentryInitializing = false;
    }
    if (posthogPromise) {
      queuedEvents = [];
      posthogInitializing = false;
    }
    return { sentry: false, posthog: false };
  }

  return runtimeMod.initTelemetryRuntime(
    config,
    {
      ...(sentryPromise ? { sentryPromise, retrySentry: loaders.loadSentry } : {}),
      ...(posthogPromise ? { posthogPromise, retryPostHog: loaders.loadPostHog } : {}),
    },
    {
      defaultPostHogHost: DEFAULT_POSTHOG_HOST,
      posthogCookielessDefaults: POSTHOG_COOKIELESS_INIT_DEFAULTS,
      normalizeEnvValue,
      resolveSentryTracesSampleRate,
      isTelemetryBlocked,
      clearTabAnalyticsStorage,
      setSentryInitializing: (value) => {
        sentryInitializing = value;
      },
      clearQueuedExceptions: () => {
        queuedExceptions = [];
      },
      setPendingSentryInit: (fn) => {
        pendingSentryInit = fn;
      },
      completeSentryInit: ({ client, activeClient, errorRedactionApi: redactionApi }) => {
        sentryClient = client;
        sentryActiveClient = activeClient;
        errorRedactionApi = redactionApi;
        sentryInitialized = true;
        pendingSentryInit = null;
        flushQueuedExceptions();
      },
      setPostHogInitializing: (value) => {
        posthogInitializing = value;
      },
      clearQueuedEvents: () => {
        queuedEvents = [];
      },
      setPendingPostHogInit: (fn) => {
        pendingPostHogInit = fn;
      },
      completePostHogInit: ({ client, telemetryCatalogApi: catalogApi }) => {
        posthogClient = client;
        telemetryCatalogApi = catalogApi;
        posthogInitialized = true;
        pendingPostHogInit = null;
        flushQueuedEvents();
      },
      retryInit: (retryConfig, retryLoaders) => void initTelemetry(retryConfig, retryLoaders),
    },
  );
}

export interface ClientSentrySdkModuleLike<TIntegration = unknown> {
  init: (options: SentryInitOptions & { integrations?: TIntegration[] }) => unknown;
  breadcrumbsIntegration: (options?: { dom?: boolean }) => TIntegration;
  browserTracingIntegration: () => TIntegration;
  globalHandlersIntegration: (options?: {
    onerror?: boolean;
    onunhandledrejection?: boolean;
  }) => TIntegration;
  captureException: (exception: unknown, context?: SentryCaptureContext) => unknown;
  getClient: () => SentryClientHandleLike | undefined;
}

export function createClientSentryAdapter<TIntegration = unknown>(
  sentry: ClientSentrySdkModuleLike<TIntegration>,
): SentryModuleLike {
  const {
    init,
    breadcrumbsIntegration,
    browserTracingIntegration,
    globalHandlersIntegration,
    captureException: sentryCaptureException,
    getClient,
  } = sentry;
  return {
    init: (options) =>
      init({
        ...options,
        integrations: [
          breadcrumbsIntegration({ dom: false }),
          browserTracingIntegration(),
          globalHandlersIntegration({ onerror: false, onunhandledrejection: false }),
        ],
      }),
    captureException: (exception, context) => sentryCaptureException(exception, context),
    getClient: () => getClient(),
  };
}

export async function initClientTelemetry(): Promise<TelemetryInitResult> {
  const hasEnv = typeof import.meta.env !== 'undefined';
  const sentryDsn =
    hasEnv && import.meta.env.VITE_SENTRY_DSN
      ? normalizeEnvValue(import.meta.env.VITE_SENTRY_DSN)
      : undefined;
  const posthogKey =
    hasEnv && import.meta.env.VITE_POSTHOG_KEY
      ? normalizeEnvValue(import.meta.env.VITE_POSTHOG_KEY)
      : undefined;

  if (!sentryDsn) {
    sentryUnavailable = true;
    queuedExceptions = [];
  }
  if (!posthogKey) {
    posthogUnavailable = true;
    queuedEvents = [];
  }
  if (!sentryDsn && !posthogKey) return { sentry: false, posthog: false };

  const loaders: TelemetryLoaders = {};
  if (hasEnv && import.meta.env.VITE_SENTRY_DSN) {
    loaders.loadSentry = async () => createClientSentryAdapter(await import('@sentry/react'));
  }
  if (hasEnv && import.meta.env.VITE_POSTHOG_KEY) {
    loaders.loadPostHog = async () => (await import('posthog-js/dist/module.no-external')).default;
  }

  return initTelemetry(
    {
      sentryDsn,
      sentryEnvironment: hasEnv ? normalizeEnvValue(import.meta.env.MODE) : undefined,
      sentryRelease: hasEnv
        ? normalizeSentryRelease(
            import.meta.env.VITE_SENTRY_RELEASE || import.meta.env.VITE_APP_VERSION,
          )
        : undefined,
      posthogKey,
      posthogHost: hasEnv ? normalizeEnvValue(import.meta.env.VITE_POSTHOG_HOST) : undefined,
    },
    loaders,
  );
}

export function registerTelemetryTestResetHook(hook: () => void): void {
  telemetryTestResetHooks.add(hook);
}

export function resetTelemetryStateForTests(): void {
  sentryInitialized =
    sentryInitializing =
    sentryUnavailable =
    posthogInitialized =
    posthogInitializing =
    posthogUnavailable =
      false;
  sentryClient =
    sentryActiveClient =
    errorRedactionApi =
    posthogClient =
    telemetryCatalogApi =
    pendingSentryInit =
    pendingPostHogInit =
      null;
  queuedEvents = [];
  queuedExceptions = [];
  emittedSingletonEvents.clear();
  for (const hook of telemetryTestResetHooks) {
    hook();
  }
  preferenceSubscription.reset();
  unregisterUsageSignalBridge?.();
  unregisterUsageSignalBridge = null;
}
