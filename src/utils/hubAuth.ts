/**
 * Sends the optional Hub access token with API requests.
 *
 * The server checks this token when protection is enabled. The token is never
 * built into the bundle: it is requested once on the device via the in-app
 * unlock modal after an HTTP 401, kept in localStorage, and replayed across
 * coalesced requests.
 */

export const HUB_TOKEN_STORAGE_KEY = 'fm27_hub_access_token_v1';

export type HubTokenRequester = () => Promise<string | null> | string | null;

export interface HubAuthOptions {
  fetchImpl?: typeof fetch;
  /** Return the token (sync or async), or null if the user declines. */
  promptForToken?: HubTokenRequester;
  /** Off for background reports, which must never open a dialog. */
  promptOnUnauthorized?: boolean;
}

let registeredTokenRequester: HubTokenRequester | null = null;
let activePromptPromise: Promise<string | null> | null = null;
let promptedThisPageLoad = false;

export function registerHubTokenRequester(requester: HubTokenRequester | null): () => void {
  registeredTokenRequester = requester;
  return () => {
    if (registeredTokenRequester === requester) {
      registeredTokenRequester = null;
    }
  };
}

export function readStoredHubToken(): string | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const stored = localStorage.getItem(HUB_TOKEN_STORAGE_KEY);
    return stored && stored.trim() ? stored.trim() : null;
  } catch {
    return null;
  }
}

export function storeHubToken(token: string | null): void {
  if (typeof localStorage === 'undefined') return;
  try {
    if (token && token.trim()) {
      localStorage.setItem(HUB_TOKEN_STORAGE_KEY, token.trim());
    } else {
      localStorage.removeItem(HUB_TOKEN_STORAGE_KEY);
    }
  } catch {
    // A blocked localStorage only costs the user a prompt on the next request.
  }
}

function normalizeToken(raw: string | null | undefined): string | null {
  return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
}

function withAuthHeader(init: RequestInit, token: string | null): RequestInit {
  const headers = new Headers(init.headers);
  if (token) headers.set('x-hub-access-token', token);
  return { ...init, headers };
}

/** A body that can be sent twice; a stream cannot. */
function bodyIsReplayable(body: BodyInit | null | undefined): boolean {
  return !(typeof ReadableStream !== 'undefined' && body instanceof ReadableStream);
}

async function requestTokenOnce(requester: HubTokenRequester): Promise<string | null> {
  if (activePromptPromise) {
    return activePromptPromise;
  }
  promptedThisPageLoad = true;
  const promptPromise = Promise.resolve()
    .then(() => requester())
    .then((answer) => normalizeToken(answer))
    .catch(() => null);
  activePromptPromise = promptPromise;
  try {
    return await promptPromise;
  } finally {
    if (activePromptPromise === promptPromise) {
      activePromptPromise = null;
    }
  }
}

export async function hubAuthFetch(
  input: RequestInfo | URL,
  init: RequestInit = {},
  options: HubAuthOptions = {},
): Promise<Response> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const allowPrompt = options.promptOnUnauthorized !== false;
  const token = readStoredHubToken();
  const response = await fetchImpl(input, withAuthHeader(init, token));
  if (response.status !== 401 || !allowPrompt) return response;
  if (!bodyIsReplayable(init.body)) return response;

  let answered: string | null = null;
  if (activePromptPromise) {
    answered = await activePromptPromise;
  } else {
    if (promptedThisPageLoad) return response;
    const requester = options.promptForToken ?? registeredTokenRequester;
    if (!requester) return response;
    answered = await requestTokenOnce(requester);
  }

  if (!answered) return response;
  storeHubToken(answered);
  return fetchImpl(input, withAuthHeader(init, answered));
}

/** Test seam: forget that a prompt already happened on this page load. */
export function resetHubAuthPromptStateForTests(): void {
  promptedThisPageLoad = false;
  activePromptPromise = null;
  registeredTokenRequester = null;
}
