/**
 * Sends the optional Hub access token with API requests.
 *
 * The server checks this token when protection is enabled. The token is never
 * built into the bundle: it is requested once on the device via the in-app
 * unlock modal after an HTTP 401, kept in localStorage, and replayed across
 * coalesced requests.
 */

import { resolveDevicePreferenceStorage, type StorageLike } from './browserStorage';
import { isUsageSignalsEnabled } from './usageSignals';

export const HUB_TOKEN_STORAGE_KEY = 'fm27_hub_access_token_v1';
const TELEMETRY_OPT_OUT_HEADER = 'x-fm27-telemetry-opt-out';
const TELEMETRY_SESSION_HEADER = 'x-fm27-session-id';
const AI_ANALYST_SESSION_ROUTE_RE = /^\/api\/fm27\/(?:tactical-chat|match-debrief|journey-report)$/;

export interface HubTokenPromptContext {
  rejectedPreviousToken: boolean;
}

export type HubTokenRequester = (
  context?: HubTokenPromptContext,
) => Promise<string | null> | string | null;

export interface HubAuthOptions {
  fetchImpl?: typeof fetch;
  /** Return the token (sync or async), or null if the user declines. */
  promptForToken?: HubTokenRequester;
  /** Off for background reports, which must never open a dialog. */
  promptOnUnauthorized?: boolean;
}

let registeredTokenRequester: HubTokenRequester | null = null;
let activePromptPromise: Promise<string | null> | null = null;
let lastSubmissionRejected = false;
let ephemeralTabSessionId: string | null = null;

export function registerHubTokenRequester(requester: HubTokenRequester | null): () => void {
  registeredTokenRequester = requester;
  return () => {
    if (registeredTokenRequester === requester) {
      registeredTokenRequester = null;
    }
  };
}

export function readStoredHubToken(
  storage: StorageLike | null = resolveDevicePreferenceStorage(),
): string | null {
  if (!storage) return null;
  try {
    return normalizeToken(storage.getItem(HUB_TOKEN_STORAGE_KEY));
  } catch {
    return null;
  }
}

export function storeHubToken(
  token: string | null,
  storage: StorageLike | null = resolveDevicePreferenceStorage(),
): void {
  lastSubmissionRejected = false;
  if (!storage) return;
  const normalized = normalizeToken(token);
  try {
    if (normalized) {
      storage.setItem(HUB_TOKEN_STORAGE_KEY, normalized);
    } else {
      storage.removeItem(HUB_TOKEN_STORAGE_KEY);
    }
  } catch {
    // A blocked localStorage only costs the user a prompt on the next request.
  }
}

function normalizeToken(raw: string | null | undefined): string | null {
  return typeof raw === 'string' ? raw.trim() || null : null;
}

function isAiAnalystSessionRoute(input: RequestInfo | URL): boolean {
  try {
    const pathname =
      input instanceof URL
        ? input.pathname
        : new URL(typeof input === 'string' ? input : input.url, 'http://localhost').pathname;
    return AI_ANALYST_SESSION_ROUTE_RE.test(pathname);
  } catch {
    return false;
  }
}

function withAuthHeader(
  input: RequestInfo | URL,
  init: RequestInit,
  token: string | null,
): RequestInit {
  const headers = new Headers(
    init.headers ??
      (typeof Request !== 'undefined' && input instanceof Request ? input.headers : undefined),
  );
  if (token) headers.set('x-hub-access-token', token);
  const optedIn = isUsageSignalsEnabled();
  if (!optedIn) {
    ephemeralTabSessionId = null;
    headers.delete(TELEMETRY_SESSION_HEADER);
    headers.set(TELEMETRY_OPT_OUT_HEADER, '1');
  } else {
    headers.delete(TELEMETRY_OPT_OUT_HEADER);
    if (isAiAnalystSessionRoute(input)) {
      headers.set(TELEMETRY_SESSION_HEADER, (ephemeralTabSessionId ??= crypto.randomUUID()));
    } else {
      headers.delete(TELEMETRY_SESSION_HEADER);
    }
  }
  return { ...init, headers };
}

function requestTokenOnce(
  requester: HubTokenRequester,
  context: HubTokenPromptContext,
): Promise<string | null> {
  if (activePromptPromise) return activePromptPromise;
  const promptPromise = Promise.resolve()
    .then(() => requester(context))
    .then(normalizeToken, () => null)
    .finally(() => {
      if (activePromptPromise === promptPromise) activePromptPromise = null;
    });
  return (activePromptPromise = promptPromise);
}

export async function hubAuthFetch(
  input: RequestInfo | URL,
  init: RequestInit = {},
  options: HubAuthOptions = {},
): Promise<Response> {
  const { fetchImpl = fetch, promptOnUnauthorized = true, promptForToken } = options;
  const token = readStoredHubToken();
  const response = await fetchImpl(input, withAuthHeader(input, init, token));
  if (response.status !== 401) return response;

  if (token && readStoredHubToken() === token) storeHubToken(null);

  if (
    !promptOnUnauthorized ||
    (typeof ReadableStream !== 'undefined' && init.body instanceof ReadableStream)
  ) {
    return response;
  }

  const requester = promptForToken ?? registeredTokenRequester;
  if (!activePromptPromise && !requester) return response;
  const answered = await (activePromptPromise ??
    requestTokenOnce(requester!, {
      rejectedPreviousToken: !!token || lastSubmissionRejected,
    }));

  if (!answered) {
    lastSubmissionRejected = false;
    return response;
  }

  const retryResponse = await fetchImpl(input, withAuthHeader(input, init, answered));
  const unauthorized = retryResponse.status === 401;
  storeHubToken(unauthorized ? null : answered);
  lastSubmissionRejected = unauthorized;
  return retryResponse;
}

/** Test seam: reset in-flight prompt state, registered requester, and ephemeral tab session. */
export function resetHubAuthPromptStateForTests(): void {
  activePromptPromise = null;
  registeredTokenRequester = null;
  lastSubmissionRejected = false;
  ephemeralTabSessionId = null;
}
