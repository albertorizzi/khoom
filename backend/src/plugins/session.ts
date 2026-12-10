// The session cookie, read once per request. Routes declare `preHandler: app.requireSession`
// and then read `request.user`; nothing else touches the cookie.
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { readSession, renewSession, SESSION_COOKIE, SESSION_TTL_MS } from "../auth/session.ts";
import type { Db } from "../db/client.ts";
import { apiError } from "../errors.ts";

declare module "fastify" {
  interface FastifyInstance {
    db: Db;
    /** 401 unless the request carries a live session; sets `request.user`. */
    requireSession: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
  interface FastifyRequest {
    user: { id: string } | null;
  }
}

/** Options of the session cookie. `secure` is off only when the dApp is served over http. */
export function cookieOptions(secure: boolean, maxAgeMs = SESSION_TTL_MS) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure,
    path: "/",
    maxAge: Math.floor(maxAgeMs / 1000),
  };
}

/**
 * The signed-in user of a request that went through `requireSession`. A route reads it
 * through this, so no route carries an assertion about what the hook already guaranteed.
 */
export function sessionUserId(request: FastifyRequest): string {
  if (!request.user) throw apiError(401, "UNAUTHORIZED", "Sign in with your wallet to continue.");
  return request.user.id;
}

export function registerSession(app: FastifyInstance, { secure }: { secure: boolean }) {
  app.decorateRequest("user", null);

  app.decorate("requireSession", async (request: FastifyRequest, reply: FastifyReply) => {
    const token = request.cookies[SESSION_COOKIE];
    const session = token ? await readSession(app.db, token) : null;
    if (!token || !session) {
      throw apiError(401, "UNAUTHORIZED", "Sign in with your wallet to continue.");
    }
    const renewed = await renewSession(app.db, session.id, session.expiresAt);
    if (renewed) reply.setCookie(SESSION_COOKIE, token, cookieOptions(secure));
    request.user = { id: session.userId };
  });
}
