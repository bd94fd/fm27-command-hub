import { loadFm27BinaryDictionary } from './fm27BinaryDictionary';
import { buildClubGovernanceState } from './clubGovernanceAndTactics';
import {
  buildLiveTacticalAnalystContext,
  type LiveAnalystStateInput,
} from './tacticalAnalystContext';
import {
  diagnoseTacticalAnalystPayload as diagnoseTacticalAnalystPayloadCore,
  logTacticalAnalystPayloadDiagnostics as logTacticalAnalystPayloadDiagnosticsCore,
  runPreFlightAnalystValidation as runPreFlightAnalystValidationCore,
  type AnalystDiagnosticsLogger,
  type AnalystPayloadDiagnosticsReport,
  type AnalystPayloadGovernanceDeps,
  type AnalystRequestDiagnosticsMeta,
  type PreFlightPayloadValidationResult,
  type PreFlightRequiredFieldKey,
} from './analystPayloadCore';

export * from './analystPayloadCore';

const SYNC_GOVERNANCE_DEPS: AnalystPayloadGovernanceDeps = {
  loadFm27BinaryDictionary,
  buildClubGovernanceState,
};

export function diagnoseTacticalAnalystPayload(
  state: LiveAnalystStateInput,
  requestMeta: AnalystRequestDiagnosticsMeta = {},
): AnalystPayloadDiagnosticsReport {
  return diagnoseTacticalAnalystPayloadCore(
    state,
    requestMeta,
    buildLiveTacticalAnalystContext,
    SYNC_GOVERNANCE_DEPS,
  );
}

export function logTacticalAnalystPayloadDiagnostics(
  state: LiveAnalystStateInput,
  requestMeta: AnalystRequestDiagnosticsMeta = {},
  logger: AnalystDiagnosticsLogger = console,
): AnalystPayloadDiagnosticsReport {
  return logTacticalAnalystPayloadDiagnosticsCore(
    state,
    requestMeta,
    logger,
    buildLiveTacticalAnalystContext,
    SYNC_GOVERNANCE_DEPS,
  );
}

export function runPreFlightAnalystValidation(
  state: LiveAnalystStateInput,
  requestMeta: AnalystRequestDiagnosticsMeta = {},
  options: {
    logToConsole?: boolean;
    logger?: AnalystDiagnosticsLogger;
  } = {},
): {
  diagnostics: AnalystPayloadDiagnosticsReport;
  payload: Record<PreFlightRequiredFieldKey, unknown>;
  validation: PreFlightPayloadValidationResult;
} {
  return runPreFlightAnalystValidationCore(
    state,
    requestMeta,
    options,
    buildLiveTacticalAnalystContext,
    SYNC_GOVERNANCE_DEPS,
  );
}
