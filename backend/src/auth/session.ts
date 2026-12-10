// Sessions. The cookie is the only secret the server side of Khoom holds, and it holds it
// for the length of one request: the database keeps the SHA-256 of the token, never the
// token (PRD R1.4). No keys and no mnemonics are ever stored (architecture rule 7).
import { createHash, randomBytes } from "node:crypto";
import type { SessionUser } from "@khoom/model";
import { and, eq, gt, lt } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { sessions, userWallets } from "../db/schema.ts";

export const SESSION_COOKIE = "khoom_session";
/** A session lasts a week, so a signer is not thrown out in the middle of a co-signing flow. */
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Renewed when less than this is left, on any authenticated request. */
export const SESSION_RENEW_MS = 24 * 60 * 60 * 1000;

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

/** Opens a session and returns the token to put in the cookie. It is never stored. */
export async function createSession(db: Db, userId: string): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await db.insert(sessions).values({
    userId,
    tokenHash: hash(token),
    expiresAt: new Date(Date.now() + SESSION_TTL_MS),
  });
  return token;
}

/**
 * The session of `token`, or null when there is none, it expired or the token was tampered
 * with. Expired rows are deleted as they are met, which is why no scheduler is needed.
 */
export async function readSession(db: Db, token: string) {
  const now = new Date();
  const [row] = await db
    .select()
    .from(sessions)
    .where(and(eq(sessions.tokenHash, hash(token)), gt(sessions.expiresAt, now)));
  if (!row) {
    await db.delete(sessions).where(lt(sessions.expiresAt, now));
    return null;
  }
  return row;
}

/** Extends a session that is about to end, and says whether the cookie must be sent again. */
export async function renewSession(db: Db, id: string, expiresAt: Date): Promise<Date | null> {
  if (expiresAt.getTime() - Date.now() > SESSION_RENEW_MS) return null;
  const next = new Date(Date.now() + SESSION_TTL_MS);
  await db.update(sessions).set({ expiresAt: next }).where(eq(sessions.id, id));
  return next;
}

export async function destroySession(db: Db, token: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.tokenHash, hash(token)));
}

/** What `GET /api/auth/me` answers: the user and the wallets they have proved. */
export async function sessionUser(db: Db, userId: string): Promise<SessionUser> {
  const wallets = await db.select().from(userWallets).where(eq(userWallets.userId, userId));
  return {
    userId,
    wallets: wallets.map((w) => ({
      chain: w.chain,
      address: w.address,
      key: w.key,
      createdAt: w.createdAt.toISOString(),
    })),
  };
}
