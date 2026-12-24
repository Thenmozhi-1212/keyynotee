// Every error leaves the server in one shape: { code, message, details }.
// The code is for programs; the message is for people, in plain words (guide B3).
import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';

export class ApiError extends Error {
  status: number;
  code: string;
  details?: Record<string, unknown>;
  constructor(status: number, code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** 400 bad input, 401 not signed in, 403 not allowed, 404 not found, 409 a rule blocked it, 422 valid shape, invalid value. */
export function fail(status: 400 | 401 | 403 | 404 | 409 | 422 | 429 | 503, code: string, message: string, details?: Record<string, unknown>): never {
  throw new ApiError(status, code, message, details);
}

export function notFound(code: string, message: string): never {
  fail(404, code, message);
}

/** Validate a request body or query against a schema; the first problem becomes the message. */
export function parse<S extends z.ZodType>(schema: S, value: unknown): z.infer<S> {
  const r = schema.safeParse(value ?? {});
  if (r.success) return r.data;
  const issue = r.error.issues[0];
  const where = issue.path.length ? `${issue.path.join('.')}: ` : '';
  fail(400, 'bad_request', `${where}${issue.message}`);
}

export function errorHandler(err: FastifyError | ApiError, req: FastifyRequest, reply: FastifyReply) {
  if (err instanceof ApiError) {
    return reply.status(err.status).send({ code: err.code, message: err.message, details: err.details });
  }
  if (err.statusCode === 429) {
    return reply.status(429).send({ code: 'too_many_requests', message: 'Too many tries. Wait a minute and try again.' });
  }
  if (err.validation || err.code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE' || err.code === 'FST_ERR_CTP_EMPTY_JSON_BODY' || (err.statusCode && err.statusCode < 500)) {
    return reply.status(err.statusCode ?? 400).send({ code: 'bad_request', message: 'The request was not understood. Refresh the page and try again.' });
  }
  // Never send a stack trace or "500 error" to the screen.
  req.log.error({ err }, 'unhandled error');
  return reply.status(500).send({ code: 'server_error', message: 'Something went wrong on the server. Try again; if it keeps happening, tell the producer.' });
}
