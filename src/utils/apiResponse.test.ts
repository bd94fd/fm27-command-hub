import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ApiResponseError,
  describeApiFailure,
  formatAiErrorMessage,
  formatAnalystFallbackNotice,
  formatOfflineFallbackReason,
  isMissingAiKeyError,
  OFFLINE_FAILURE_REASON,
  isRecoverableAnalystFailure,
  parseJsonApiResponse,
  sanitizeReaderNote,
  sanitizeReaderNotes,
  toApiResponseError,
} from './apiResponse.ts';

test('parseJsonApiResponse parses valid JSON payloads cleanly', async () => {
  const res = new Response(JSON.stringify({ ok: true, count: 3 }), {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
  const data = await parseJsonApiResponse<{ ok: boolean; count: number }>(res);
  assert.deepEqual(data, { ok: true, count: 3 });
});

test('parseJsonApiResponse rejects HTML proxy error pages cleanly without raw JSON parse errors', async () => {
  const res = new Response('<!doctype html><html><body>502 Bad Gateway</body></html>', {
    status: 502,
    headers: { 'Content-Type': 'text/html' },
  });
  await assert.rejects(
    () => parseJsonApiResponse(res),
    (err: unknown) => {
      assert.ok(err instanceof ApiResponseError);
      assert.equal(err.status, 502);
      assert.equal(err.isHtml, true);
      assert.equal(err.retryable, true);
      assert.match(err.message, /HTML error page/i);
      return true;
    },
  );
});

test('parseJsonApiResponse surfaces server JSON error messages and status-specific fallbacks', async () => {
  const jsonErrRes = new Response(JSON.stringify({ error: 'Rate limit hit' }), {
    status: 429,
    headers: { 'Content-Type': 'application/json' },
  });
  await assert.rejects(
    () => parseJsonApiResponse(jsonErrRes),
    (err: unknown) => {
      assert.ok(err instanceof ApiResponseError);
      assert.equal(err.status, 429);
      assert.equal(err.retryable, true);
      assert.equal(err.reason, 'Rate limit hit');
      return true;
    },
  );

  const timeoutRes = new Response('', { status: 504 });
  await assert.rejects(
    () => parseJsonApiResponse(timeoutRes),
    (err: unknown) => err instanceof ApiResponseError && err.status === 504 && err.retryable,
  );

  const notFoundRes = new Response('', { status: 404 });
  await assert.rejects(
    () => parseJsonApiResponse(notFoundRes),
    (err: unknown) => err instanceof ApiResponseError && err.status === 404 && !err.retryable,
  );

  const tooLargeRes = new Response('', { status: 413 });
  await assert.rejects(
    () => parseJsonApiResponse(tooLargeRes),
    (err: unknown) => err instanceof ApiResponseError && err.status === 413 && !err.retryable,
  );
});

test('parseJsonApiResponse rejects HTTP 200 HTML shell fallback as non-json retryable error', async () => {
  const res = new Response('<!doctype html><html><body>SPA Shell</body></html>', {
    status: 200,
    headers: { 'Content-Type': 'text/html' },
  });
  await assert.rejects(
    () => parseJsonApiResponse(res),
    (err: unknown) => {
      assert.ok(err instanceof ApiResponseError);
      assert.equal(err.kind, 'non-json');
      assert.equal(err.isHtml, true);
      assert.equal(err.retryable, true);
      return true;
    },
  );
});

test('describeApiFailure, toApiResponseError, and isRecoverableAnalystFailure handle network and HTTP failures', () => {
  const netErr = toApiResponseError(new TypeError('Failed to fetch'));
  assert.equal(netErr.kind, 'network');
  assert.equal(netErr.status, 0);
  assert.equal(netErr.retryable, true);
  assert.match(describeApiFailure(netErr), /^Network error:/);
  assert.equal(isRecoverableAnalystFailure(netErr), true);

  const badReq = new ApiResponseError('HTTP 400: Invalid input', {
    status: 400,
    kind: 'http',
    retryable: false,
    reason: 'Invalid input',
  });
  assert.equal(describeApiFailure(badReq), 'HTTP 400: Invalid input');
  assert.equal(isRecoverableAnalystFailure(badReq), false);
  assert.equal(isRecoverableAnalystFailure(new Error('HTTP 503 Service Unavailable')), true);
});

test('describeApiFailure says the device is offline instead of quoting a fetch error', () => {
  const netErr = toApiResponseError(new TypeError('Failed to fetch'));
  assert.equal(describeApiFailure(netErr, { isOffline: true }), OFFLINE_FAILURE_REASON);
  assert.match(describeApiFailure(netErr, { isOffline: false }), /^Network error:/);
  // A server-side 500 while offline is still a server problem, not a signal problem.
  const serverErr = new ApiResponseError('boom', {
    status: 500,
    kind: 'http',
    retryable: true,
  });
  assert.equal(describeApiFailure(serverErr, { isOffline: true }), 'HTTP 500: boom');
});

test('sanitizeReaderNote and sanitizeReaderNotes strip GitHub issue URLs and deduplicate', () => {
  const noisy =
    'Partial tactic schema mismatch. Please report it at https://github.com/example/fmsave/issues with the output of fmsave validate.';
  const clean = sanitizeReaderNote(noisy);
  assert.equal(clean, 'Partial tactic schema mismatch.');
  assert.ok(!clean.includes('https://'));

  const deduped = sanitizeReaderNotes([
    noisy,
    'Partial tactic schema mismatch.',
    '   ',
    'See https://example.com/docs for details.',
  ]);
  assert.deepEqual(deduped, ['Partial tactic schema mismatch.', 'See for details.']);
  assert.deepEqual(sanitizeReaderNotes(null), []);
});

test('parseJsonApiResponse preserves structured error code on ApiResponseError', async () => {
  const res = new Response(
    JSON.stringify({
      code: 'AI_KEY_MISSING',
      error: 'Live AI briefings are unavailable on this server right now.',
    }),
    {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    },
  );
  await assert.rejects(
    () => parseJsonApiResponse(res),
    (err: unknown) => {
      assert.ok(err instanceof ApiResponseError);
      assert.equal(err.status, 500);
      assert.equal(err.code, 'AI_KEY_MISSING');
      assert.equal(isMissingAiKeyError(err), true);
      return true;
    },
  );
});

test('isMissingAiKeyError matches both AI_KEY_MISSING code and legacy missing-key patterns', () => {
  assert.equal(
    isMissingAiKeyError(
      new ApiResponseError('HTTP 500: unavailable', {
        status: 500,
        kind: 'http',
        retryable: true,
        code: 'AI_KEY_MISSING',
      }),
    ),
    true,
  );
  assert.equal(isMissingAiKeyError({ code: 'AI_KEY_MISSING' }), true);
  assert.equal(
    isMissingAiKeyError(new Error('GEMINI_API_KEY is missing. Set GEMINI_API_KEY in .env')),
    true,
  );
  assert.equal(isMissingAiKeyError('API key not configured'), true);
  assert.equal(isMissingAiKeyError(new Error('Random validation failure')), false);
});

test('formatAiErrorMessage converts missing-key, rate-limit, timeout, 404, 413, 502, and network errors into plain copy with zero env var names', () => {
  const keyMissing = new ApiResponseError('HTTP 500: GEMINI_API_KEY is missing', {
    status: 500,
    kind: 'http',
    retryable: true,
    code: 'AI_KEY_MISSING',
    reason: 'GEMINI_API_KEY is missing',
  });
  for (const surface of ['analyst', 'match-debrief', 'journey'] as const) {
    const msg = formatAiErrorMessage(keyMissing, { surface });
    assert.ok(!msg.includes('GEMINI_API_KEY'), `surface ${surface} leaked GEMINI_API_KEY`);
    assert.match(msg, /unavailable on this server/i);
  }

  for (const surface of ['analyst', 'match-debrief', 'journey'] as const) {
    const notFound = new ApiResponseError('HTTP 404: Not found', {
      status: 404,
      kind: 'http',
      retryable: false,
    });
    assert.match(formatAiErrorMessage(notFound, { surface }), /preview host/i);
  }

  const rateLimited = new ApiResponseError('HTTP 429: Quota exceeded', {
    status: 429,
    kind: 'http',
    retryable: true,
  });
  assert.match(formatAiErrorMessage(rateLimited), /busy right now/i);

  const timeout = new ApiResponseError('HTTP 504: Gateway timeout', {
    status: 504,
    kind: 'http',
    retryable: true,
  });
  assert.match(formatAiErrorMessage(timeout), /timed out/i);

  const tooLarge = new ApiResponseError('HTTP 413: Payload too large', {
    status: 413,
    kind: 'http',
    retryable: false,
  });
  assert.match(formatAiErrorMessage(tooLarge), /too large/i);

  const htmlGateway = new ApiResponseError('HTTP 502: HTML page', {
    status: 502,
    kind: 'http',
    retryable: true,
    isHtml: true,
  });
  assert.match(formatAiErrorMessage(htmlGateway), /unexpected response/i);

  const netErr = toApiResponseError(new TypeError('Failed to fetch'));
  assert.match(formatAiErrorMessage(netErr, { isOffline: true }), /offline/i);
  assert.match(formatAiErrorMessage(netErr, { isOffline: false }), /Check your connection/i);

  const rawEnvLeak = new Error('HTTP 400: Missing HUB_ACCESS_TOKEN in your .env file.');
  const sanitized = formatAiErrorMessage(rawEnvLeak);
  assert.ok(!sanitized.includes('HUB_ACCESS_TOKEN'));
  assert.ok(!sanitized.includes('.env'));
  assert.ok(!sanitized.startsWith('HTTP 400'));

  assert.match(
    formatAiErrorMessage(null, { surface: 'analyst' }),
    /Live AI Analyst could not complete/,
  );
  assert.match(
    formatAiErrorMessage(null, { surface: 'match-debrief' }),
    /Live AI Match Debrief could not complete/,
  );
  assert.match(
    formatAiErrorMessage(null, { surface: 'journey' }),
    /Live AI Journey Briefing could not complete/,
  );
});

test('R244: formatAnalystFallbackNotice and formatOfflineFallbackReason emit plain language with zero jargon', () => {
  const forbidden = /\bHTTP\b|Network error|API key|static preview|Zero-API-Key/i;
  const err404 = new ApiResponseError('HTTP 404: Not found', {
    status: 404,
    kind: 'http',
    retryable: false,
  });
  const err429 = new ApiResponseError('HTTP 429: Quota exceeded', {
    status: 429,
    kind: 'http',
    retryable: true,
  });
  const err504 = new ApiResponseError('HTTP 504: Gateway timeout', {
    status: 504,
    kind: 'http',
    retryable: true,
  });
  const netErr = toApiResponseError(new TypeError('Failed to fetch'));

  const playbookNotice = formatAnalystFallbackNotice(err404, { hasLoadedSave: false });
  assert.equal(
    playbookNotice,
    'Live AI Analyst is unavailable right now. Answered locally from the FM27 Playbook.',
  );

  const clubNotice = formatAnalystFallbackNotice(err429, { hasLoadedSave: true });
  assert.equal(
    clubNotice,
    'Live AI Analyst is busy right now. Answered locally using your saved club data.',
  );

  const retrying = formatAnalystFallbackNotice(err504, {
    stage: 'retrying_fast',
    primaryModeLabel: 'Deep Analyst',
  });
  assert.match(retrying, /Deep Analyst could not finish.*Retrying with Fast Co-Pilot/);

  const fastAnswered = formatAnalystFallbackNotice(null, {
    stage: 'fast_answered',
    primaryModeLabel: 'Deep Analyst',
  });
  assert.equal(fastAnswered, 'Deep Analyst could not finish. Fast Co-Pilot answered instead.');

  const offlineReason = formatOfflineFallbackReason(netErr, { isOffline: true });
  assert.equal(offlineReason, 'You appear to be offline');

  const onlineNetReason = formatOfflineFallbackReason(netErr, { isOffline: false });
  assert.equal(onlineNetReason, 'Could not reach Live AI Analyst right now');

  for (const text of [
    playbookNotice,
    clubNotice,
    retrying,
    fastAnswered,
    offlineReason,
    onlineNetReason,
  ]) {
    assert.doesNotMatch(text, forbidden);
  }
});

test('R332: formatAiErrorMessage intercepts JS runtime errors and returns plain-language surface fallbacks', () => {
  const runtimeErrors: unknown[] = [
    new TypeError("Cannot read properties of undefined (reading 'meta')"),
    new ReferenceError('decodedPayload is not defined'),
    new RangeError('toFixed() digits argument must be between 0 and 100'),
    new SyntaxError('Unexpected token u in JSON'),
    new Error("Cannot read properties of null (reading 'toFixed')"),
  ];

  for (const err of runtimeErrors) {
    const analystMsg = formatAiErrorMessage(err, { surface: 'analyst' });
    assert.equal(analystMsg, 'Live AI Analyst could not complete this request.');
    assert.doesNotMatch(analystMsg, /TypeError|ReferenceError|RangeError|SyntaxError|Cannot read/i);

    const debriefMsg = formatAiErrorMessage(err, { surface: 'match-debrief' });
    assert.equal(
      debriefMsg,
      'Live AI Match Debrief could not complete this request. Try again in a moment.',
    );

    const journeyMsg = formatAiErrorMessage(err, { surface: 'journey' });
    assert.equal(
      journeyMsg,
      'Live AI Journey Briefing could not complete this request. Try again in a moment.',
    );
  }

  // Network TypeErrors still map to connection/offline copy
  assert.match(
    formatAiErrorMessage(new TypeError('Failed to fetch'), { isOffline: false }),
    /Could not reach the AI service/i,
  );
  assert.match(
    formatAiErrorMessage(new TypeError('Failed to fetch'), { isOffline: true }),
    /You appear to be offline/i,
  );
});

test('R389: formatAiErrorMessage and formatOfflineFallbackReason map HTTP 401 to plain authentication copy without HUB_ACCESS_TOKEN', () => {
  const unauthErr = new ApiResponseError('HTTP 401: Missing HUB_ACCESS_TOKEN', {
    status: 401,
    kind: 'http',
    retryable: false,
    reason: 'Missing HUB_ACCESS_TOKEN',
  });

  for (const surface of ['analyst', 'match-debrief', 'journey'] as const) {
    const msg = formatAiErrorMessage(unauthErr, { surface });
    assert.match(msg, /access token/i);
    assert.doesNotMatch(msg, /HUB_ACCESS_TOKEN|\b401\b/);
  }

  const raw401 = new Error('HTTP 401 Unauthorized');
  const rawMsg = formatAiErrorMessage(raw401, { surface: 'analyst' });
  assert.match(rawMsg, /access token/i);
  assert.doesNotMatch(rawMsg, /HUB_ACCESS_TOKEN|\b401\b/);

  const fallbackReason = formatOfflineFallbackReason(unauthErr, { isOffline: false });
  assert.match(fallbackReason, /access token/i);
  assert.doesNotMatch(fallbackReason, /HUB_ACCESS_TOKEN|\b401\b/);
});

test('R443: formatAnalystFallbackNotice appends plain-language screenshot warning when attachedImageCount > 0 offline', () => {
  const forbidden = /\bHTTP\b|\b404\b|\b503\b|API key|GEMINI_API_KEY/i;
  const err503 = new ApiResponseError('HTTP 503: Service unavailable', {
    status: 503,
    kind: 'http',
    retryable: true,
  });

  const noImages = formatAnalystFallbackNotice(err503, {
    hasLoadedSave: true,
    stage: 'offline_fallback',
    attachedImageCount: 0,
  });
  assert.doesNotMatch(noImages, /screenshot/i);

  const singleImage = formatAnalystFallbackNotice(err503, {
    hasLoadedSave: true,
    stage: 'offline_fallback',
    attachedImageCount: 1,
  });
  assert.equal(
    singleImage,
    'Live AI Analyst is busy right now. Answered locally using your saved club data. Attached screenshot cannot be inspected offline.',
  );
  assert.doesNotMatch(singleImage, forbidden);

  const multiImages = formatAnalystFallbackNotice(err503, {
    hasLoadedSave: false,
    stage: 'offline_fallback',
    attachedImageCount: 3,
  });
  assert.equal(
    multiImages,
    'Live AI Analyst is busy right now. Answered locally from the FM27 Playbook. Attached screenshots (3) cannot be inspected offline.',
  );
  assert.doesNotMatch(multiImages, forbidden);

  // Live retry/fast stages do not emit offline screenshot warnings
  const retryingFast = formatAnalystFallbackNotice(err503, {
    stage: 'retrying_fast',
    primaryModeLabel: 'Deep Analyst',
    attachedImageCount: 2,
  });
  assert.doesNotMatch(retryingFast, /cannot be inspected offline/i);
});
