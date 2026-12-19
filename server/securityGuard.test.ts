import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';
import {
  createPayloadSecurityGuard,
  createPreBodySecurityGuard,
  createSecurityGuard,
  extractClientIp,
  extractProvidedHubToken,
  verifyHubAccessToken,
} from './middleware/securityGuard.ts';

interface MockResponseState {
  statusCode: number | null;
  jsonBody: Record<string, unknown> | null;
}

function createMockReq(
  options: {
    ip?: string;
    remoteAddress?: string;
    headers?: Record<string, string | string[] | undefined>;
    body?: unknown;
  } = {},
): Request {
  return {
    ip: options.ip,
    socket: {
      remoteAddress: options.remoteAddress,
    },
    headers: options.headers ?? {},
    body: options.body,
  } as unknown as Request;
}

function createMockRes(): { res: Response; state: MockResponseState } {
  const state: MockResponseState = {
    statusCode: null,
    jsonBody: null,
  };
  const res = {
    status(code: number) {
      state.statusCode = code;
      return res;
    },
    json(payload: Record<string, unknown>) {
      state.jsonBody = payload;
      return res;
    },
  } as unknown as Response;
  return { res, state };
}

function runMiddleware(
  middleware: (req: Request, res: Response, next: (err?: unknown) => void) => unknown,
  req: Request,
): {
  nextCalled: boolean;
  nextError: unknown;
  statusCode: number | null;
  jsonBody: Record<string, unknown> | null;
} {
  const { res, state } = createMockRes();
  let nextCalled = false;
  let nextError: unknown = undefined;
  middleware(req, res, (err?: unknown) => {
    nextCalled = true;
    nextError = err;
  });
  return {
    nextCalled,
    nextError,
    statusCode: state.statusCode,
    jsonBody: state.jsonBody,
  };
}

describe('server/middleware/securityGuard', () => {
  it('extractClientIp prefers trimmed req.ip, then socket.remoteAddress, then unknown', () => {
    assert.equal(extractClientIp(createMockReq({ ip: ' 192.168.1.5 ' })), '192.168.1.5');
    assert.equal(
      extractClientIp(createMockReq({ ip: '   ', remoteAddress: '10.0.0.42' })),
      '10.0.0.42',
    );
    assert.equal(extractClientIp(createMockReq({ ip: '', remoteAddress: undefined })), 'unknown');
  });

  it('extractProvidedHubToken prioritizes Authorization bearer over x-hub-access-token and falls back cleanly', () => {
    const bothReq = createMockReq({
      headers: {
        authorization: 'Bearer primary-token',
        'x-hub-access-token': 'fallback-token',
      },
    });
    assert.equal(extractProvidedHubToken(bothReq), 'primary-token');

    const mixedCaseBearerReq = createMockReq({
      headers: {
        authorization: '  bEaReR   trimmed-token  ',
      },
    });
    assert.equal(extractProvidedHubToken(mixedCaseBearerReq), 'trimmed-token');

    const nonBearerFallbackReq = createMockReq({
      headers: {
        authorization: 'Basic dXNlcjpwYXNz',
        'x-hub-access-token': '  header-fallback-token  ',
      },
    });
    assert.equal(extractProvidedHubToken(nonBearerFallbackReq), 'header-fallback-token');

    const emptyBearerFallbackReq = createMockReq({
      headers: {
        authorization: 'Bearer   ',
        'x-hub-access-token': 'header-when-bearer-empty',
      },
    });
    assert.equal(extractProvidedHubToken(emptyBearerFallbackReq), 'header-when-bearer-empty');

    const missingReq = createMockReq({ headers: {} });
    assert.equal(extractProvidedHubToken(missingReq), '');

    assert.equal(verifyHubAccessToken('secret-123', 'secret-123'), true);
    assert.equal(verifyHubAccessToken('secret-123', 'wrong'), false);
  });

  it('createPreBodySecurityGuard enforces HUB_ACCESS_TOKEN with Bearer/header fallback and HTTP 401 rejection', () => {
    let nowMs = 10_000;
    const guard = createPreBodySecurityGuard({
      hubAccessToken: 'hub-secret-xyz',
      rateLimitWindowMs: 60_000,
      rateLimitMaxRequests: 10,
      now: () => nowMs,
    });

    const missing = runMiddleware(guard, createMockReq({ ip: '10.1.0.1' }));
    assert.equal(missing.nextCalled, false);
    assert.equal(missing.statusCode, 401);
    assert.match(
      String(missing.jsonBody?.error),
      /Unauthorized: invalid or missing HUB_ACCESS_TOKEN/i,
    );

    const invalid = runMiddleware(
      guard,
      createMockReq({
        ip: '10.1.0.1',
        headers: { 'x-hub-access-token': 'wrong-token' },
      }),
    );
    assert.equal(invalid.nextCalled, false);
    assert.equal(invalid.statusCode, 401);

    const validHeaderFallback = runMiddleware(
      guard,
      createMockReq({
        ip: '10.1.0.1',
        headers: {
          authorization: 'Basic ignored',
          'x-hub-access-token': 'hub-secret-xyz',
        },
      }),
    );
    assert.equal(validHeaderFallback.nextCalled, true);
    assert.equal(validHeaderFallback.statusCode, null);

    nowMs += 100;
    const validBearer = runMiddleware(
      guard,
      createMockReq({
        ip: '10.1.0.1',
        headers: {
          authorization: 'Bearer hub-secret-xyz',
          'x-hub-access-token': 'ignored-wrong-fallback',
        },
      }),
    );
    assert.equal(validBearer.nextCalled, true);
    assert.equal(validBearer.statusCode, null);
  });

  it('pruneStaleIps prunes expired timestamps and evicts the oldest tracked IP at MAX_TRACKED_IPS (2,000)', () => {
    // 1. Verify expired IP deletion and partial timestamp trimming via injectable now clock
    let clockMs = 1_000;
    const pruneGuard = createPreBodySecurityGuard({
      rateLimitWindowMs: 10_000,
      rateLimitMaxRequests: 2,
      now: () => clockMs,
    });

    assert.equal(runMiddleware(pruneGuard, createMockReq({ ip: '10.0.0.1' })).nextCalled, true);
    assert.equal(runMiddleware(pruneGuard, createMockReq({ ip: '10.0.0.2' })).nextCalled, true);

    clockMs = 6_000;
    assert.equal(runMiddleware(pruneGuard, createMockReq({ ip: '10.0.0.1' })).nextCalled, true);
    // 10.0.0.1 now has [1_000, 6_000] and is rate-limited at t=6_000
    assert.equal(runMiddleware(pruneGuard, createMockReq({ ip: '10.0.0.1' })).statusCode, 429);

    // Advance past rateLimitWindowMs so pruneStaleIps runs: cutoff = 12_000 - 10_000 = 2_000.
    // 10.0.0.2 ([1_000]) is deleted completely; 10.0.0.1 ([1_000, 6_000]) is trimmed to [6_000].
    clockMs = 12_000;
    assert.equal(runMiddleware(pruneGuard, createMockReq({ ip: '10.0.0.3' })).nextCalled, true);

    // 10.0.0.1 should now have 1 remaining slot in the window before hitting 429
    assert.equal(runMiddleware(pruneGuard, createMockReq({ ip: '10.0.0.1' })).nextCalled, true);
    const secondAfterTrim = runMiddleware(pruneGuard, createMockReq({ ip: '10.0.0.1' }));
    assert.equal(secondAfterTrim.nextCalled, false);
    assert.equal(secondAfterTrim.statusCode, 429);

    // 2. Verify MAX_TRACKED_IPS (2,000) eviction evicts the oldest tracked IP within the same window
    const fixedNowMs = 100_000;
    const evictionGuard = createPreBodySecurityGuard({
      rateLimitWindowMs: 60_000,
      rateLimitMaxRequests: 1,
      now: () => fixedNowMs,
    });

    for (let i = 0; i < 2000; i += 1) {
      const ip = `10.0.${Math.floor(i / 256)}.${i % 256}`;
      const result = runMiddleware(evictionGuard, createMockReq({ ip }));
      assert.equal(result.nextCalled, true, `expected distinct IP #${i} (${ip}) to pass`);
    }

    // The 2,001st distinct IP triggers pruneStaleIps at size >= MAX_TRACKED_IPS and evicts oldest (10.0.0.0)
    const ip2001 = runMiddleware(evictionGuard, createMockReq({ ip: '10.1.0.1' }));
    assert.equal(ip2001.nextCalled, true);

    // 10.0.0.2 is still tracked (not the oldest entry) -> 429
    assert.equal(runMiddleware(evictionGuard, createMockReq({ ip: '10.0.0.2' })).statusCode, 429);

    // 10.0.0.0 was evicted -> allowed again at the same timestamp
    const oldestReentry = runMiddleware(evictionGuard, createMockReq({ ip: '10.0.0.0' }));
    assert.equal(oldestReentry.nextCalled, true);
    assert.equal(oldestReentry.statusCode, null);
  });

  it('payloadSecurityGuard enforces single/multi-image 413 caps, unserializable 400 errors, and text budgets', () => {
    const guard = createPayloadSecurityGuard({
      maxImageBytes: 12,
      maxMessageChars: 20,
      maxMatchSummaryChars: 40,
      maxHistoryInputChars: 50,
      maxContextChars: 15,
      maxAggregatePromptChars: 35,
    });

    // Single imageBase64 with data-URI prefix & padding exceeding 12 bytes -> 413
    const sixteenByteB64 = Buffer.alloc(16, 0x41).toString('base64');
    const singleImgTooLarge = runMiddleware(
      guard,
      createMockReq({
        body: { imageBase64: `data:image/png;base64,${sixteenByteB64}` },
      }),
    );
    assert.equal(singleImgTooLarge.nextCalled, false);
    assert.equal(singleImgTooLarge.statusCode, 413);
    assert.match(String(singleImgTooLarge.jsonBody?.error), /Image payload exceeds/i);

    // Empty / whitespace-only base64 is handled safely (0 bytes)
    const emptyB64 = runMiddleware(
      guard,
      createMockReq({
        body: { imageBase64: '   ' },
      }),
    );
    assert.equal(emptyB64.nextCalled, true);

    // Multi-image array where each image is <= 12 bytes (7 bytes each, with '=' padding) but combined is 14 > 12 -> 413
    const sevenByteB64 = Buffer.alloc(7, 0x42).toString('base64'); // ends with '=='
    const eightByteB64 = Buffer.alloc(8, 0x43).toString('base64'); // ends with '='
    const multiImgTooLarge = runMiddleware(
      guard,
      createMockReq({
        body: {
          images: [
            null,
            { mimeType: 'image/png' },
            { base64: sevenByteB64, mimeType: 'image/png' },
            { base64: eightByteB64, mimeType: 'image/png' },
          ],
        },
      }),
    );
    assert.equal(multiImgTooLarge.nextCalled, false);
    assert.equal(multiImgTooLarge.statusCode, 413);
    assert.match(String(multiImgTooLarge.jsonBody?.error), /Attached images exceed/i);

    // Multi-image array within combined cap -> passes
    const multiImgOk = runMiddleware(
      guard,
      createMockReq({
        body: {
          images: [{ base64: sevenByteB64, mimeType: 'image/png' }],
        },
      }),
    );
    assert.equal(multiImgOk.nextCalled, true);

    // Unserializable structured field (circular object) -> 400
    const circularMatch: Record<string, unknown> = { opponent: 'Test FC' };
    circularMatch.self = circularMatch;
    const circularStructRes = runMiddleware(
      guard,
      createMockReq({ body: { matchSummary: circularMatch } }),
    );
    assert.equal(circularStructRes.nextCalled, false);
    assert.equal(circularStructRes.statusCode, 400);
    assert.equal(
      circularStructRes.jsonBody?.error,
      'Field "matchSummary" could not be serialized.',
    );

    // Unserializable history array (circular object inside history) -> 400
    const circularTurn: Record<string, unknown> = { role: 'user', text: 'hi' };
    circularTurn.self = circularTurn;
    const circularHistoryRes = runMiddleware(
      guard,
      createMockReq({ body: { history: [circularTurn] } }),
    );
    assert.equal(circularHistoryRes.nextCalled, false);
    assert.equal(circularHistoryRes.statusCode, 400);
    assert.equal(circularHistoryRes.jsonBody?.error, 'Field "history" could not be serialized.');

    // Oversized string field -> 413
    const oversizedMsg = runMiddleware(guard, createMockReq({ body: { message: 'x'.repeat(21) } }));
    assert.equal(oversizedMsg.statusCode, 413);
    assert.match(String(oversizedMsg.jsonBody?.error), /Field "message" exceeds/i);

    // Oversized structured field (string or object) -> 413
    const oversizedStruct = runMiddleware(
      guard,
      createMockReq({ body: { matchSummary: 'x'.repeat(41) } }),
    );
    assert.equal(oversizedStruct.statusCode, 413);
    assert.match(String(oversizedStruct.jsonBody?.error), /Field "matchSummary" exceeds/i);

    // Oversized history -> 413
    const oversizedHistory = runMiddleware(
      guard,
      createMockReq({ body: { history: [{ role: 'user', text: 'a'.repeat(50) }] } }),
    );
    assert.equal(oversizedHistory.statusCode, 413);
    assert.match(String(oversizedHistory.jsonBody?.error), /Field "history" exceeds/i);

    // Context fields are trimmed to maxContextChars, and aggregate prompt cap returns 413
    const contextReq = createMockReq({
      body: {
        liveAppContext: 'a'.repeat(30),
        importedFileContext: 'b'.repeat(30),
        notes: 'c'.repeat(30),
      },
    });
    const aggregateRes = runMiddleware(guard, contextReq);
    assert.equal((contextReq.body as Record<string, string>).liveAppContext.length, 15);
    assert.equal((contextReq.body as Record<string, string>).importedFileContext.length, 15);
    assert.equal((contextReq.body as Record<string, string>).notes.length, 15);
    assert.equal(aggregateRes.statusCode, 413);
    assert.match(String(aggregateRes.jsonBody?.error), /Combined prompt text exceeds/i);

    // Non-object / Buffer body passes cleanly
    assert.equal(
      runMiddleware(guard, createMockReq({ body: Buffer.from('raw') })).nextCalled,
      true,
    );
    assert.equal(
      runMiddleware(guard, createMockReq({ body: { matchSummary: 123 } })).nextCalled,
      true,
    );
  });

  it('createSecurityGuard composes pre-body and payload guards', () => {
    const combined = createSecurityGuard({
      hubAccessToken: 'combo-token',
      maxMessageChars: 10,
      now: () => 50_000,
    });

    const unauth = runMiddleware(
      combined,
      createMockReq({ ip: '10.2.0.1', body: { message: 'ok' } }),
    );
    assert.equal(unauth.statusCode, 401);

    const tooLong = runMiddleware(
      combined,
      createMockReq({
        ip: '10.2.0.1',
        headers: { 'x-hub-access-token': 'combo-token' },
        body: { message: 'this message is too long' },
      }),
    );
    assert.equal(tooLong.statusCode, 413);

    const ok = runMiddleware(
      combined,
      createMockReq({
        ip: '10.2.0.1',
        headers: { authorization: 'Bearer combo-token' },
        body: { message: 'short' },
      }),
    );
    assert.equal(ok.nextCalled, true);
  });

  it('R549: caps history contribution to maxHistoryTotalChars (22,000) while enforcing 48,000 raw history and 60,000 aggregate caps', () => {
    const defaultGuard = createPayloadSecurityGuard();

    // 1. 6-turn 30,000-char raw history + 15,500 liveAppContext + 17,500 importedFileContext + 1,000 message
    //    = 64,000 raw chars, but capped history (22,000) brings aggregate to 56,000 <= 60,000 -> passes
    const sixTurnHistory = [
      { role: 'user', text: 'U'.repeat(4_500) },
      { role: 'assistant', text: 'A'.repeat(5_500) },
      { role: 'user', text: 'U'.repeat(4_500) },
      { role: 'assistant', text: 'A'.repeat(5_500) },
      { role: 'user', text: 'U'.repeat(4_500) },
      { role: 'assistant', text: 'A'.repeat(5_500) },
    ];
    const validSixTurnRes = runMiddleware(
      defaultGuard,
      createMockReq({
        body: {
          message: 'M'.repeat(1_000),
          liveAppContext: 'L'.repeat(15_500),
          importedFileContext: 'I'.repeat(17_500),
          history: sixTurnHistory,
        },
      }),
    );
    assert.equal(validSixTurnRes.nextCalled, true);
    assert.equal(validSixTurnRes.statusCode, null);

    // 2. Raw serialized history > MAX_HISTORY_INPUT_CHARS (48,000) still fails early with HTTP 413
    const oversizedRawHistoryRes = runMiddleware(
      defaultGuard,
      createMockReq({
        body: {
          message: 'Short question',
          history: [
            { role: 'user', text: 'H'.repeat(25_000) },
            { role: 'assistant', text: 'R'.repeat(25_000) },
          ],
        },
      }),
    );
    assert.equal(oversizedRawHistoryRes.nextCalled, false);
    assert.equal(oversizedRawHistoryRes.statusCode, 413);
    assert.match(
      String(oversizedRawHistoryRes.jsonBody?.error),
      /Field "history" exceeds the 48,000-character limit/i,
    );

    // 3. Non-history fields + Math.min(rawHistoryChars, 22,000) > 60,000 still fails with HTTP 413
    const overAggregateRes = runMiddleware(
      defaultGuard,
      createMockReq({
        body: {
          message: 'M'.repeat(2_500),
          liveAppContext: 'L'.repeat(18_000),
          importedFileContext: 'I'.repeat(18_000),
          history: sixTurnHistory,
        },
      }),
    );
    assert.equal(overAggregateRes.nextCalled, false);
    assert.equal(overAggregateRes.statusCode, 413);
    assert.match(
      String(overAggregateRes.jsonBody?.error),
      /Combined prompt text exceeds the 60,000-character limit/i,
    );

    // 4. Custom maxHistoryTotalChars option is respected
    const customCapGuard = createPayloadSecurityGuard({
      maxHistoryInputChars: 100,
      maxHistoryTotalChars: 10,
      maxAggregatePromptChars: 25,
    });
    const customPass = runMiddleware(
      customCapGuard,
      createMockReq({
        body: {
          message: 'M'.repeat(15),
          history: [{ role: 'user', text: 'H'.repeat(40) }],
        },
      }),
    );
    assert.equal(customPass.nextCalled, true);

    const customFail = runMiddleware(
      customCapGuard,
      createMockReq({
        body: {
          message: 'M'.repeat(16),
          history: [{ role: 'user', text: 'H'.repeat(40) }],
        },
      }),
    );
    assert.equal(customFail.nextCalled, false);
    assert.equal(customFail.statusCode, 413);
  });
});
