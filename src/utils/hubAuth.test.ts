import assert from 'node:assert/strict';
import test from 'node:test';
import {
  activateDemoSessionStorage,
  createMemoryStorage,
  deactivateDemoSessionStorage,
} from './browserStorage.ts';
import {
  HUB_TOKEN_STORAGE_KEY,
  hubAuthFetch,
  readStoredHubToken,
  registerHubTokenRequester,
  resetHubAuthPromptStateForTests,
  storeHubToken,
} from './hubAuth.ts';
import { USAGE_PREFERENCE_STORAGE_KEY } from './usageSignals.ts';

const TELEMETRY_OPT_OUT_HEADER = 'x-fm27-telemetry-opt-out';
const TELEMETRY_SESSION_HEADER = 'x-fm27-session-id';

function fakeStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  };
}

async function withStorage<T>(fn: () => Promise<T> | T): Promise<T> {
  const globalObject = globalThis as { localStorage?: unknown; window?: unknown };
  const previousLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'window');
  globalObject.localStorage = fakeStorage();
  try {
    return await fn();
  } finally {
    if (previousLocalStorage) {
      Object.defineProperty(globalThis, 'localStorage', previousLocalStorage);
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
    if (previousWindow) {
      Object.defineProperty(globalThis, 'window', previousWindow);
    } else {
      Reflect.deleteProperty(globalThis, 'window');
    }
  }
}

test('hubAuthFetch sends no token when none is stored, and keeps other headers', async () => {
  await withStorage(async () => {
    const seen: RequestInit[] = [];
    const fetchImpl = (async (_input: RequestInfo | URL, init: RequestInit = {}) => {
      seen.push(init);
      return new Response('{}', { status: 200 });
    }) as typeof fetch;

    await hubAuthFetch(
      '/api/health',
      { headers: { 'content-type': 'application/json' } },
      { fetchImpl },
    );

    const headers = new Headers(seen[0].headers);
    assert.equal(headers.get('x-hub-access-token'), null);
    assert.equal(headers.get('content-type'), 'application/json');
  });
});

test('hubAuthFetch sends the stored token', async () => {
  await withStorage(async () => {
    storeHubToken('  secret-token  ');
    assert.equal(readStoredHubToken(), 'secret-token');
    assert.equal(globalThis.localStorage?.getItem(HUB_TOKEN_STORAGE_KEY), 'secret-token');

    const seen: string[] = [];
    const fetchImpl = (async (_input: RequestInfo | URL, init: RequestInit = {}) => {
      seen.push(new Headers(init.headers).get('x-hub-access-token') ?? '');
      return new Response('{}', { status: 200 });
    }) as typeof fetch;

    await hubAuthFetch('/api/health', {}, { fetchImpl });
    assert.deepEqual(seen, ['secret-token']);
  });
});

test('a 401 asks once, stores the answer and retries with it', async () => {
  await withStorage(async () => {
    resetHubAuthPromptStateForTests();
    const tokensSent: string[] = [];
    let prompts = 0;
    const fetchImpl = (async (_input: RequestInfo | URL, init: RequestInit = {}) => {
      const token = new Headers(init.headers).get('x-hub-access-token');
      tokensSent.push(token ?? '');
      return new Response('{}', { status: token === 'typed-token' ? 200 : 401 });
    }) as typeof fetch;

    const response = await hubAuthFetch(
      '/api/fm27/tactical-chat',
      { method: 'POST', body: '{}' },
      {
        fetchImpl,
        promptForToken: () => {
          prompts += 1;
          return 'typed-token';
        },
      },
    );

    assert.equal(response.status, 200);
    assert.equal(prompts, 1);
    assert.deepEqual(tokensSent, ['', 'typed-token']);
    assert.equal(readStoredHubToken(), 'typed-token');
  });
});

test('declining the prompt returns the 401 instead of looping', async () => {
  await withStorage(async () => {
    resetHubAuthPromptStateForTests();
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return new Response('{}', { status: 401 });
    }) as typeof fetch;

    const response = await hubAuthFetch(
      '/api/health',
      {},
      { fetchImpl, promptForToken: () => null },
    );

    assert.equal(response.status, 401);
    assert.equal(calls, 1);
    assert.equal(readStoredHubToken(), null);
  });
});

test('background reports never open a token dialog', async () => {
  await withStorage(async () => {
    resetHubAuthPromptStateForTests();
    let prompts = 0;
    const fetchImpl = (async () => new Response('{}', { status: 401 })) as typeof fetch;

    const response = await hubAuthFetch(
      '/api/fm27/client-error',
      { method: 'POST', body: '{}' },
      {
        fetchImpl,
        promptOnUnauthorized: false,
        promptForToken: () => {
          prompts += 1;
          return 'typed-token';
        },
      },
    );

    assert.equal(response.status, 401);
    assert.equal(prompts, 0);
  });
});

test('a streaming body is not replayed after a 401', async () => {
  await withStorage(async () => {
    resetHubAuthPromptStateForTests();
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return new Response('{}', { status: 401 });
    }) as typeof fetch;
    const stream = new ReadableStream();

    const response = await hubAuthFetch(
      '/api/fm27/decode-save/chunk',
      { method: 'POST', body: stream },
      {
        fetchImpl,
        promptForToken: () => 'typed-token',
      },
    );

    assert.equal(response.status, 401);
    assert.equal(calls, 1);
  });
});

test('R337: concurrent 401 requests coalesce into one registered async modal session and retry together', async () => {
  await withStorage(async () => {
    resetHubAuthPromptStateForTests();
    let promptCalls = 0;
    let resolvePrompt: ((token: string | null) => void) | null = null;
    const unregister = registerHubTokenRequester(
      () =>
        new Promise<string | null>((resolve) => {
          promptCalls += 1;
          resolvePrompt = resolve;
        }),
    );

    const seenByUrl = new Map<string, string[]>();
    const fetchImpl = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = String(input);
      const token = new Headers(init.headers).get('x-hub-access-token') ?? '';
      seenByUrl.set(url, [...(seenByUrl.get(url) ?? []), token]);
      return new Response('{}', { status: token === 'batch-secret' ? 200 : 401 });
    }) as typeof fetch;

    try {
      const first = hubAuthFetch(
        '/api/fm27/tactical-chat',
        { method: 'POST', body: '{}' },
        { fetchImpl },
      );
      const second = hubAuthFetch(
        '/api/fm27/match-debrief',
        { method: 'POST', body: '{}' },
        { fetchImpl },
      );

      // Wait a microtask tick so both initial 401s reach the coalesced prompt gate
      await new Promise((resolve) => setTimeout(resolve, 10));
      assert.equal(promptCalls, 1);
      assert.ok(resolvePrompt);
      (resolvePrompt as (token: string | null) => void)('  batch-secret  ');

      const [resA, resB] = await Promise.all([first, second]);
      assert.equal(resA.status, 200);
      assert.equal(resB.status, 200);
      assert.equal(promptCalls, 1);
      assert.equal(readStoredHubToken(), 'batch-secret');
      assert.deepEqual(seenByUrl.get('/api/fm27/tactical-chat'), ['', 'batch-secret']);
      assert.deepEqual(seenByUrl.get('/api/fm27/match-debrief'), ['', 'batch-secret']);
    } finally {
      unregister();
      resetHubAuthPromptStateForTests();
    }
  });
});

test('R389: cancelling the registered prompt resolves coalesced 401s cleanly and allows a subsequent user-triggered call to prompt again', async () => {
  await withStorage(async () => {
    resetHubAuthPromptStateForTests();
    let promptCalls = 0;
    let resolvePrompt: ((token: string | null) => void) | null = null;
    const unregister = registerHubTokenRequester(
      () =>
        new Promise<string | null>((resolve) => {
          promptCalls += 1;
          resolvePrompt = resolve;
        }),
    );

    const fetchImpl = (async (_input: RequestInfo | URL, init: RequestInit = {}) => {
      const token = new Headers(init.headers).get('x-hub-access-token') ?? '';
      return new Response('{}', { status: token === 'later-secret' ? 200 : 401 });
    }) as typeof fetch;

    try {
      const first = hubAuthFetch(
        '/api/fm27/tactical-chat',
        { method: 'POST', body: '{}' },
        { fetchImpl },
      );
      const second = hubAuthFetch(
        '/api/fm27/journey-report',
        { method: 'POST', body: '{}' },
        { fetchImpl },
      );

      await new Promise((resolve) => setTimeout(resolve, 10));
      assert.equal(promptCalls, 1);
      (resolvePrompt as ((token: string | null) => void) | null)?.(null);

      const [resA, resB] = await Promise.all([first, second]);
      assert.equal(resA.status, 401);
      assert.equal(resB.status, 401);
      assert.equal(readStoredHubToken(), null);

      const thirdPromise = hubAuthFetch(
        '/api/fm27/match-debrief',
        { method: 'POST', body: '{}' },
        { fetchImpl },
      );
      await new Promise((resolve) => setTimeout(resolve, 10));
      assert.equal(promptCalls, 2);
      (resolvePrompt as ((token: string | null) => void) | null)?.('later-secret');

      const third = await thirdPromise;
      assert.equal(third.status, 200);
      assert.equal(readStoredHubToken(), 'later-secret');
    } finally {
      unregister();
      resetHubAuthPromptStateForTests();
    }
  });
});

test('R389: mistyped token is not persisted on 401, limits to one retry per submission, and valid follow-up token saves and unlocks', async () => {
  await withStorage(async () => {
    resetHubAuthPromptStateForTests();
    const contexts: Array<{ rejectedPreviousToken: boolean } | undefined> = [];
    const answers = ['wrong-token', 'valid-token'];
    let fetchCalls = 0;

    const fetchImpl = (async (_input: RequestInfo | URL, init: RequestInit = {}) => {
      fetchCalls += 1;
      const token = new Headers(init.headers).get('x-hub-access-token') ?? '';
      return new Response('{}', { status: token === 'valid-token' ? 200 : 401 });
    }) as typeof fetch;

    const promptForToken = (ctx?: { rejectedPreviousToken: boolean }) => {
      contexts.push(ctx);
      return answers.shift() ?? null;
    };

    const firstRes = await hubAuthFetch(
      '/api/fm27/tactical-chat',
      { method: 'POST', body: '{}' },
      { fetchImpl, promptForToken },
    );
    assert.equal(firstRes.status, 401);
    assert.equal(fetchCalls, 2); // initial 401 + 1 retry only
    assert.equal(readStoredHubToken(), null);
    assert.deepEqual(contexts, [{ rejectedPreviousToken: false }]);

    const secondRes = await hubAuthFetch(
      '/api/fm27/tactical-chat',
      { method: 'POST', body: '{}' },
      { fetchImpl, promptForToken },
    );
    assert.equal(secondRes.status, 200);
    assert.equal(fetchCalls, 4); // initial 401 + 1 retry with valid token
    assert.equal(readStoredHubToken(), 'valid-token');
    assert.deepEqual(contexts, [{ rejectedPreviousToken: false }, { rejectedPreviousToken: true }]);

    const thirdRes = await hubAuthFetch(
      '/api/fm27/match-debrief',
      { method: 'POST', body: '{}' },
      { fetchImpl, promptForToken },
    );
    assert.equal(thirdRes.status, 200);
    assert.equal(fetchCalls, 5); // unlocked immediately without prompting
    assert.equal(contexts.length, 2);
  });
});

test('R389: stale stored token is cleared on 401 and opens prompt with rejectedPreviousToken notice', async () => {
  await withStorage(async () => {
    resetHubAuthPromptStateForTests();
    storeHubToken('rotated-old-token');
    assert.equal(readStoredHubToken(), 'rotated-old-token');

    let observedContext: { rejectedPreviousToken: boolean } | undefined;
    let storedTokenWhenPromptOpened: string | null = 'sentinel';

    const fetchImpl = (async (_input: RequestInfo | URL, init: RequestInit = {}) => {
      const token = new Headers(init.headers).get('x-hub-access-token') ?? '';
      return new Response('{}', { status: token === 'fresh-token' ? 200 : 401 });
    }) as typeof fetch;

    const response = await hubAuthFetch(
      '/api/fm27/tactical-chat',
      { method: 'POST', body: '{}' },
      {
        fetchImpl,
        promptForToken: (ctx) => {
          observedContext = ctx;
          storedTokenWhenPromptOpened = readStoredHubToken();
          return 'fresh-token';
        },
      },
    );

    assert.equal(response.status, 200);
    assert.deepEqual(observedContext, { rejectedPreviousToken: true });
    assert.equal(storedTokenWhenPromptOpened, null);
    assert.equal(readStoredHubToken(), 'fresh-token');
  });
});

test('R337: background requests with promptOnUnauthorized: false never trigger the registered requester', async () => {
  await withStorage(async () => {
    resetHubAuthPromptStateForTests();
    let promptCalls = 0;
    const unregister = registerHubTokenRequester(async () => {
      promptCalls += 1;
      return 'should-not-be-used';
    });
    const fetchImpl = (async () => new Response('{}', { status: 401 })) as typeof fetch;

    try {
      const response = await hubAuthFetch(
        '/api/fm27/usage-signals',
        { method: 'POST', body: '{}' },
        { fetchImpl, promptOnUnauthorized: false },
      );
      assert.equal(response.status, 401);
      assert.equal(promptCalls, 0);
    } finally {
      unregister();
      resetHubAuthPromptStateForTests();
    }
  });
});

test('R626: Hub access token survives Demo Mode activation, in-demo updates, and deactivation', async () => {
  await withStorage(async () => {
    resetHubAuthPromptStateForTests();
    storeHubToken('persisted-hub-token');

    const demoStorage = createMemoryStorage();
    const demoToken = Symbol('r626-hub-auth-demo');
    activateDemoSessionStorage(demoToken, demoStorage);
    try {
      // Previously saved token remains readable and is sent on API requests during Demo Mode
      assert.equal(readStoredHubToken(), 'persisted-hub-token');
      const sentTokens: Array<string | null> = [];
      const fetchImpl = (async (_input: RequestInfo | URL, init: RequestInit = {}) => {
        sentTokens.push(new Headers(init.headers).get('x-hub-access-token'));
        return new Response('{}', { status: 200 });
      }) as typeof fetch;

      await hubAuthFetch('/api/health', {}, { fetchImpl });
      assert.deepEqual(sentTokens, ['persisted-hub-token']);

      // Updating the token during Demo Mode writes to persistent storage, not Demo Mode memory
      storeHubToken('updated-in-demo-token');
      assert.equal(readStoredHubToken(), 'updated-in-demo-token');
      assert.equal(
        globalThis.localStorage?.getItem(HUB_TOKEN_STORAGE_KEY),
        'updated-in-demo-token',
      );
      assert.equal(demoStorage.getItem(HUB_TOKEN_STORAGE_KEY), null);
    } finally {
      deactivateDemoSessionStorage(demoToken);
    }

    // Updated token survives Demo Mode exit
    assert.equal(readStoredHubToken(), 'updated-in-demo-token');
    assert.equal(globalThis.localStorage?.getItem(HUB_TOKEN_STORAGE_KEY), 'updated-in-demo-token');
  });
});

test('R674: opted-in requests send a stable in-memory tab session header without persisting it, while opted-out requests send opt-out header and clear the session token', async () => {
  await withStorage(async () => {
    resetHubAuthPromptStateForTests();
    const seenHeaders: Headers[] = [];
    const fetchImpl = (async (_input: RequestInfo | URL, init: RequestInit = {}) => {
      seenHeaders.push(new Headers(init.headers));
      return new Response('{}', { status: 200 });
    }) as typeof fetch;

    // 1. Opted-in: two requests share one ephemeral in-memory session token and omit opt-out
    await hubAuthFetch('/api/fm27/tactical-chat', { method: 'POST' }, { fetchImpl });
    await hubAuthFetch('/api/fm27/match-debrief', { method: 'POST' }, { fetchImpl });

    const firstSession = seenHeaders[0].get(TELEMETRY_SESSION_HEADER);
    const secondSession = seenHeaders[1].get(TELEMETRY_SESSION_HEADER);
    assert.ok(firstSession && /^[A-Za-z0-9_-]{8,64}$/.test(firstSession));
    assert.equal(secondSession, firstSession);
    assert.equal(seenHeaders[0].get(TELEMETRY_OPT_OUT_HEADER), null);
    assert.equal(seenHeaders[1].get(TELEMETRY_OPT_OUT_HEADER), null);

    // Ephemeral token is never written to localStorage
    assert.equal(globalThis.localStorage?.getItem(TELEMETRY_SESSION_HEADER), null);
    assert.equal(globalThis.localStorage?.getItem(USAGE_PREFERENCE_STORAGE_KEY), null);

    // 2. User opts out via stored preference -> sends opt-out header, strips session header, clears token
    globalThis.localStorage?.setItem(USAGE_PREFERENCE_STORAGE_KEY, 'off');
    await hubAuthFetch(
      '/api/fm27/tactical-chat',
      { method: 'POST', headers: { [TELEMETRY_SESSION_HEADER]: 'stale-caller-session' } },
      { fetchImpl },
    );
    assert.equal(seenHeaders[2].get(TELEMETRY_OPT_OUT_HEADER), '1');
    assert.equal(seenHeaders[2].get(TELEMETRY_SESSION_HEADER), null);

    // 3. Re-enabling usage signals mints a fresh session token (cannot correlate across opt-out)
    globalThis.localStorage?.setItem(USAGE_PREFERENCE_STORAGE_KEY, 'on');
    await hubAuthFetch('/api/fm27/journey-report', { method: 'POST' }, { fetchImpl });
    const resumedSession = seenHeaders[3].get(TELEMETRY_SESSION_HEADER);
    assert.ok(resumedSession && /^[A-Za-z0-9_-]{8,64}$/.test(resumedSession));
    assert.notEqual(resumedSession, firstSession);
    assert.equal(seenHeaders[3].get(TELEMETRY_OPT_OUT_HEADER), null);

    // 4. Browser Global Privacy Control also forces opt-out header and omits session token
    const prevNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    Object.defineProperty(globalThis, 'navigator', {
      value: { globalPrivacyControl: true },
      configurable: true,
    });
    try {
      await hubAuthFetch('/api/fm27/tactical-chat', { method: 'POST' }, { fetchImpl });
      assert.equal(seenHeaders[4].get(TELEMETRY_OPT_OUT_HEADER), '1');
      assert.equal(seenHeaders[4].get(TELEMETRY_SESSION_HEADER), null);
    } finally {
      if (prevNavigator) {
        Object.defineProperty(globalThis, 'navigator', prevNavigator);
      } else {
        Reflect.deleteProperty(globalThis, 'navigator');
      }
      resetHubAuthPromptStateForTests();
    }
  });
});

test('R712: x-fm27-session-id is scoped strictly to the three AI Analyst routes and stripped on non-AI routes across string, URL, and Request inputs', async () => {
  await withStorage(async () => {
    resetHubAuthPromptStateForTests();
    const seenHeaders: Headers[] = [];
    const fetchImpl = (async (_input: RequestInfo | URL, init: RequestInit = {}) => {
      seenHeaders.push(new Headers(init.headers));
      return new Response('{}', { status: 200 });
    }) as typeof fetch;

    const origRandomUuid = crypto.randomUUID.bind(crypto);
    let uuidMintCount = 0;
    const prevRandomUuid = Object.getOwnPropertyDescriptor(crypto, 'randomUUID');
    Object.defineProperty(crypto, 'randomUUID', {
      value: () => {
        uuidMintCount += 1;
        return origRandomUuid();
      },
      configurable: true,
    });

    try {
      // 1. Non-AI routes omit and strip caller-supplied session IDs without minting ephemeralTabSessionId
      await hubAuthFetch(
        '/api/fm27/usage',
        { method: 'POST', headers: { [TELEMETRY_SESSION_HEADER]: 'caller-usage-session' } },
        { fetchImpl },
      );
      await hubAuthFetch(
        new URL('https://hub.example.com/api/fm27/client-error?source=client'),
        { method: 'POST', headers: { [TELEMETRY_SESSION_HEADER]: 'caller-error-session' } },
        { fetchImpl },
      );
      await hubAuthFetch(
        new Request('https://hub.example.com/api/fm27/decode-save/init', {
          method: 'POST',
          headers: {
            [TELEMETRY_SESSION_HEADER]: 'caller-decode-session',
            'x-custom-keep': 'yes',
          },
        }),
        {},
        { fetchImpl },
      );
      await hubAuthFetch('/api/health', { method: 'GET' }, { fetchImpl });
      // Malformed URL fails closed (no session header, no throw)
      await hubAuthFetch(
        'http://[::1',
        { method: 'POST', headers: { [TELEMETRY_SESSION_HEADER]: 'caller-bad-url' } },
        { fetchImpl },
      );

      for (let i = 0; i < 5; i++) {
        assert.equal(seenHeaders[i].get(TELEMETRY_SESSION_HEADER), null);
        assert.equal(seenHeaders[i].get(TELEMETRY_OPT_OUT_HEADER), null);
      }
      assert.equal(seenHeaders[2].get('x-custom-keep'), 'yes');
      assert.equal(uuidMintCount, 0, 'non-AI routes must not mint ephemeralTabSessionId');

      // 2. All three AI Analyst routes share one ephemeral session ID across string, URL, and Request inputs
      await hubAuthFetch('/api/fm27/tactical-chat?mode=deep', { method: 'POST' }, { fetchImpl });
      await hubAuthFetch(
        new URL('https://hub.example.com/api/fm27/match-debrief?round=3'),
        { method: 'POST' },
        { fetchImpl },
      );
      await hubAuthFetch(
        new Request('https://hub.example.com/api/fm27/journey-report', { method: 'POST' }),
        {},
        { fetchImpl },
      );

      const chatSession = seenHeaders[5].get(TELEMETRY_SESSION_HEADER);
      const debriefSession = seenHeaders[6].get(TELEMETRY_SESSION_HEADER);
      const journeySession = seenHeaders[7].get(TELEMETRY_SESSION_HEADER);
      assert.ok(chatSession && /^[A-Za-z0-9_-]{8,64}$/.test(chatSession));
      assert.equal(debriefSession, chatSession);
      assert.equal(journeySession, chatSession);
      assert.equal(uuidMintCount, 1);

      // 3. Subsequent non-AI route still omits session ID even after ephemeralTabSessionId is minted
      await hubAuthFetch('/api/fm27/usage', { method: 'POST' }, { fetchImpl });
      assert.equal(seenHeaders[8].get(TELEMETRY_SESSION_HEADER), null);
    } finally {
      if (prevRandomUuid) {
        Object.defineProperty(crypto, 'randomUUID', prevRandomUuid);
      } else {
        Reflect.deleteProperty(crypto, 'randomUUID');
      }
      resetHubAuthPromptStateForTests();
    }
  });
});
