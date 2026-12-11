// Every failed answer of the API has the same body, `ApiError` of @khoom/model: the frontend
// turns it into one error type (`frontend/network/errors.ts`) and shows `message`.
import type { ApiError } from "@khoom/model";
import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { ChainError } from "./chain/errors.ts";

/** Codes for the failures that are not a domain rule of ours, by status. */
const CODE_BY_STATUS: Record<number, string> = {
  400: "BAD_REQUEST",
  401: "UNAUTHORIZED",
  403: "FORBIDDEN",
  404: "NOT_FOUND",
  409: "CONFLICT",
  415: "UNSUPPORTED_MEDIA_TYPE",
  429: "TOO_MANY_REQUESTS",
};

/**
 * A failure a route states itself: the status, the `ApiError.code` the dApp switches on, and
 * the sentence it shows. Anything else thrown becomes an INTERNAL_ERROR.
 */
export function apiError(
  statusCode: number,
  code: string,
  message: string,
  extra: { retryAfter?: Date; lines?: number[] } = {},
): FastifyError {
  return Object.assign(new Error(message), {
    statusCode,
    code,
    name: "ApiError",
    ...extra,
  }) as FastifyError;
}

/** A code a route chose itself, as opposed to one Fastify produced (`FST_ERR_…`). */
const ownCode = (code: string | undefined) =>
  code !== undefined && code.length > 0 && !code.startsWith("FST_") ? code : undefined;

/**
 * Answers both what no route matched and what a route threw with an `ApiError` body. A failure of
 * ours (5xx) is logged and never described to the caller: the body only says INTERNAL_ERROR.
 */
export function registerErrorHandler(app: FastifyInstance) {
  app.setNotFoundHandler((request, reply) => {
    const body: ApiError = {
      code: "NOT_FOUND",
      message: `No route for ${request.method} ${request.url}.`,
    };
    reply.code(404).send(body);
  });

  app.setErrorHandler((error: FastifyError, request: FastifyRequest, reply: FastifyReply) => {
    const statusCode = error.statusCode ?? 500;
    // A chain failure is described to the caller even when it is a 5xx: the chain being
    // unreachable is not a secret, and the dApp shows the sentence.
    if (statusCode >= 500 && !(error instanceof ChainError)) {
      request.log.error({ err: error }, "request failed");
      const body: ApiError = { code: "INTERNAL_ERROR", message: "Internal server error." };
      reply.code(statusCode).send(body);
      return;
    }
    const body: ApiError = {
      code: ownCode(error.code) ?? CODE_BY_STATUS[statusCode] ?? "BAD_REQUEST",
      message: error.message,
    };
    const retryAfter = (error as { retryAfter?: unknown }).retryAfter;
    if (retryAfter instanceof Date) {
      body.retryAfter = retryAfter.toISOString();
      const seconds = Math.max(1, Math.ceil((retryAfter.getTime() - Date.now()) / 1000));
      reply.header("retry-after", String(seconds));
    }
    const lines = (error as { lines?: unknown }).lines;
    if (Array.isArray(lines) && lines.length > 0) body.lines = lines as number[];
    reply.code(statusCode).send(body);
  });
}
