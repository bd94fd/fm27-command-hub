import assert from 'node:assert/strict';
import test from 'node:test';
import {
  HUB_TOKEN_STORAGE_KEY,
  hubAuthFetch,
  readStoredHubToken,
  registerHubTokenRequester,
  resetHubAuthPromptStateForTests,
  storeHubToken,
} from './hubAuth.ts';

function fakeStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  };
}

async function withStorage<T>(fn: () => Promise<T> | T): Promise<T> {
  const globalObject = globalThis as { localStorage?: unknown };
  const previous = globalObject.localStorage;
  globalObject.localStorage = fakeStorage();
  try {
    return await fn();
  } finally {
    globalObject.localStorage = previous;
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

test('R337: cancelling the registered prompt resolves coalesced 401s without prompting again on the same page load', async () => {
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

    const fetchImpl = (async () => new Response('{}', { status: 401 })) as typeof fetch;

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

      const third = await hubAuthFetch(
        '/api/fm27/match-debrief',
        { method: 'POST', body: '{}' },
        { fetchImpl },
      );
      assert.equal(third.status, 401);
      assert.equal(promptCalls, 1);
      assert.equal(readStoredHubToken(), null);
    } finally {
      unregister();
      resetHubAuthPromptStateForTests();
    }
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
