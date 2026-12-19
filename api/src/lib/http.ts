import type { NextFunction, Request, RequestHandler, Response } from 'express';

/** An error with an HTTP status and a stable machine-readable code for the client. */
export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public extra: Record<string, unknown> = {}
  ) {
    super(message);
  }
}

/** Express 4 does not catch rejected promises; this forwards them to the error handler. */
export function ah(fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler {
  return (req, res, next) => {
    fn(req, res, next).catch(next);
  };
}

// Express recognises error middleware by its four parameters, so _next must stay.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message, code: err.code, ...err.extra });
    return;
  }
  // body-parser JSON errors
  if (err && typeof err === 'object' && (err as { type?: string }).type === 'entity.parse.failed') {
    res.status(400).json({ error: 'Malformed JSON body', code: 'bad_request' });
    return;
  }
  console.error('[api] unhandled error', err instanceof Error ? err.message : err);
  res.status(500).json({ error: 'Internal server error', code: 'internal' });
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(v: unknown): v is string {
  return typeof v === 'string' && UUID_RE.test(v);
}

export function requireUuid(v: unknown, what: string): string {
  if (!isUuid(v)) throw new HttpError(400, 'bad_request', `${what} must be a valid UUID`);
  return v;
}

export function badRequest(message: string): never {
  throw new HttpError(400, 'bad_request', message);
}

export function notFound(message = 'Not found'): never {
  throw new HttpError(404, 'not_found', message);
}
