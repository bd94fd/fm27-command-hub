/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { NextFunction, Request, Response } from 'express';
import {
  DEFAULT_MALFORMED_JSON_MESSAGE,
  createBodyParserErrorMiddleware,
  handleBodyParserError,
  type BodyParserErrorLike,
} from './bodyParserErrorMiddleware.ts';

interface MockRes {
  headersSent: boolean;
  locals: Record<string, unknown>;
  statusCode: number | null;
  jsonBody: unknown;
  status: (code: number) => MockRes;
  json: (body: unknown) => MockRes;
}

function createMockRes(
  opts: { headersSent?: boolean; locals?: Record<string, unknown> } = {},
): MockRes {
  const res: MockRes = {
    headersSent: opts.headersSent ?? false,
    locals: opts.locals ?? {},
    statusCode: null,
    jsonBody: null,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(body: unknown) {
      this.jsonBody = body;
      return this;
    },
  };
  return res;
}

describe('bodyParserErrorMiddleware (R729)', () => {
  it('handleBodyParserError matches all 413 variants and returns true with optional requestId', () => {
    const variants: BodyParserErrorLike[] = [
      { type: 'entity.too.large' },
      { status: 413 },
      { statusCode: 413 },
      { name: 'PayloadTooLargeError' },
    ];
    for (const err of variants) {
      const res = createMockRes();
      const handled = handleBodyParserError(err, res as unknown as Response, {
        payloadTooLargeMessage: 'Too big.',
        requestId: 'req-413',
      });
      assert.equal(handled, true);
      assert.equal(res.statusCode, 413);
      assert.deepEqual(res.jsonBody, { error: 'Too big.', requestId: 'req-413' });
    }

    const resNoId = createMockRes();
    const handledNoId = handleBodyParserError(
      { type: 'entity.too.large' },
      resNoId as unknown as Response,
      { payloadTooLargeMessage: 'Too big.' },
    );
    assert.equal(handledNoId, true);
    assert.deepEqual(resNoId.jsonBody, { error: 'Too big.' });
    assert.equal('requestId' in (resNoId.jsonBody as Record<string, unknown>), false);
  });

  it('handleBodyParserError matches entity.parse.failed with default or custom message', () => {
    const resDefault = createMockRes();
    assert.equal(
      handleBodyParserError({ type: 'entity.parse.failed' }, resDefault as unknown as Response, {
        payloadTooLargeMessage: 'Too big.',
        requestId: 'req-400',
      }),
      true,
    );
    assert.equal(resDefault.statusCode, 400);
    assert.deepEqual(resDefault.jsonBody, {
      error: DEFAULT_MALFORMED_JSON_MESSAGE,
      requestId: 'req-400',
    });

    const resCustom = createMockRes();
    assert.equal(
      handleBodyParserError({ type: 'entity.parse.failed' }, resCustom as unknown as Response, {
        payloadTooLargeMessage: 'Too big.',
        malformedJsonMessage: 'Custom malformed JSON.',
      }),
      true,
    );
    assert.equal(resCustom.statusCode, 400);
    assert.deepEqual(resCustom.jsonBody, { error: 'Custom malformed JSON.' });
  });

  it('handleBodyParserError returns false for null, undefined, and non-matching errors', () => {
    const res = createMockRes();
    assert.equal(
      handleBodyParserError(null, res as unknown as Response, {
        payloadTooLargeMessage: 'Too big.',
      }),
      false,
    );
    assert.equal(
      handleBodyParserError(undefined, res as unknown as Response, {
        payloadTooLargeMessage: 'Too big.',
      }),
      false,
    );
    assert.equal(
      handleBodyParserError({ status: 500, name: 'Error' }, res as unknown as Response, {
        payloadTooLargeMessage: 'Too big.',
      }),
      false,
    );
    assert.equal(res.statusCode, null);
  });

  it('createBodyParserErrorMiddleware returns 4-arg handler respecting headersSent, requestId, and passthrough', () => {
    const middleware = createBodyParserErrorMiddleware({
      payloadTooLargeMessage: 'Limit exceeded.',
    });
    assert.equal(middleware.length, 4);

    // headersSent delegates directly to next(err)
    const sentErr = { type: 'entity.too.large' };
    const sentRes = createMockRes({ headersSent: true, locals: { requestId: 'req-sent' } });
    let forwarded: unknown = null;
    middleware(
      sentErr,
      {} as Request,
      sentRes as unknown as Response,
      ((e?: unknown) => {
        forwarded = e;
      }) as NextFunction,
    );
    assert.equal(forwarded, sentErr);
    assert.equal(sentRes.statusCode, null);

    // Matching 413 with res.locals.requestId
    const matchedRes = createMockRes({ locals: { requestId: 'req-123' } });
    middleware(
      { statusCode: 413 },
      {} as Request,
      matchedRes as unknown as Response,
      (() => {
        assert.fail('matching error should not call next');
      }) as NextFunction,
    );
    assert.equal(matchedRes.statusCode, 413);
    assert.deepEqual(matchedRes.jsonBody, { error: 'Limit exceeded.', requestId: 'req-123' });

    // Non-matching error passes through to next(err)
    const unknownErr = new Error('boom');
    const passRes = createMockRes();
    let passedErr: unknown = null;
    middleware(
      unknownErr,
      {} as Request,
      passRes as unknown as Response,
      ((e?: unknown) => {
        passedErr = e;
      }) as NextFunction,
    );
    assert.equal(passedErr, unknownErr);
    assert.equal(passRes.statusCode, null);
  });
});
