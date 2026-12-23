import type { ErrorRequestHandler, NextFunction, Request, Response } from 'express';

export interface BodyParserErrorLike {
  type?: string;
  status?: number;
  statusCode?: number;
  name?: string;
}

export interface BodyParserErrorOptions {
  payloadTooLargeMessage: string;
  malformedJsonMessage?: string;
  requestId?: string;
}

export const DEFAULT_MALFORMED_JSON_MESSAGE =
  'Malformed JSON request body. Please retry the request.';

function isPayloadTooLargeError(err: BodyParserErrorLike): boolean {
  return (
    err.type === 'entity.too.large' ||
    err.status === 413 ||
    err.statusCode === 413 ||
    err.name === 'PayloadTooLargeError'
  );
}

export function handleBodyParserError(
  err: BodyParserErrorLike | null | undefined,
  res: Response,
  options: BodyParserErrorOptions,
): boolean {
  if (!err) {
    return false;
  }
  const requestIdField = options.requestId ? { requestId: options.requestId } : {};
  if (isPayloadTooLargeError(err)) {
    res.status(413).json({
      error: options.payloadTooLargeMessage,
      ...requestIdField,
    });
    return true;
  }
  if (err.type === 'entity.parse.failed') {
    res.status(400).json({
      error: options.malformedJsonMessage ?? DEFAULT_MALFORMED_JSON_MESSAGE,
      ...requestIdField,
    });
    return true;
  }
  return false;
}

export function createBodyParserErrorMiddleware(
  options: Omit<BodyParserErrorOptions, 'requestId'>,
): ErrorRequestHandler {
  return (err: BodyParserErrorLike, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      return next(err);
    }
    const requestId = res.locals.requestId as string | undefined;
    if (handleBodyParserError(err, res, { ...options, requestId })) {
      return;
    }
    return next(err);
  };
}
