import { stripInlineCitations } from './analystCitations';

/**
 * Strips inline citations and any existing leading numeric list prefix
 * (e.g. `1. `, `2) `) from an Immediate In-Game Action item so rendered `<ol>`
 * lists and copied numbered lists never double-number (`1. 1. ...`).
 */
export function normalizeImmediateClickText(clickItem: string): string {
  return stripInlineCitations(clickItem)
    .replace(/^\s*\d+[.)]\s+/, '')
    .trim();
}

/**
 * Decides whether the Hub should display the Pre-Flight "Re-import Required" warning.
 * Suppressed while a `.fm` save import/background stage (e.g. Stage 4/4 fixtures &
 * match results) is still running so incomplete in-flight data never triggers a false
 * extraction-failure alert.
 */
export function buildPreFlightFailureSignature(
  missingFields: readonly string[],
  saveDate: string,
  playerCount: number,
): string {
  return `${missingFields.join(',')}:${saveDate}:${playerCount}`;
}

export function shouldShowPreFlightWarningBanner(options: {
  validation: { valid: boolean } | null | undefined;
  isImportInProgress: boolean;
  dismissedSignature: string | null;
  currentSignature: string | null;
  hasHydratedFmSave?: boolean;
}): boolean {
  return (
    options.hasHydratedFmSave !== false &&
    !options.isImportInProgress &&
    Boolean(options.validation && !options.validation.valid) &&
    options.dismissedSignature !== options.currentSignature
  );
}

export function shouldRunPreFlightAnalystValidation(options: {
  hasLoadedSave: boolean;
  isActive: boolean;
  isDesktopViewport: boolean;
  isMobileHomeOpen: boolean;
  mobileHubView: 'chat' | 'league' | 'finances' | 'journey' | 'data';
}): boolean {
  return (
    options.hasLoadedSave &&
    options.isActive &&
    (options.isDesktopViewport || (!options.isMobileHomeOpen && options.mobileHubView === 'chat'))
  );
}
