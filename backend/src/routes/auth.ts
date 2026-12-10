// Wallet sign-in: challenge, verification, session (PRD R1). No passwords and no emails;
// the identity of a user is the wallet keys they have proved they hold, and those keys are
// the ones `smart_account` lists, so the Ethereum public key recovered here is kept.
import type { FastifyPluginAsyncTypebox } from "@fastify/type-provider-typebox";
import {
  type Chain,
  Challenge,
  ChallengeRequest,
  type Network,
  SessionUser,
  VerifyRequest,
} from "@khoom/model";
import { ProofError, verifyProof } from "@khoom/off-chain";
import { and, eq, gt, isNull } from "drizzle-orm";
import { CHALLENGE_TTL_MS, newNonce, signInMessage } from "../auth/message.ts";
import { createSession, destroySession, SESSION_COOKIE, sessionUser } from "../auth/session.ts";
import type { Db } from "../db/client.ts";
import { authChallenges, users, userWallets } from "../db/schema.ts";
import { apiError } from "../errors.ts";
import { cookieOptions, sessionUserId } from "../plugins/session.ts";

/** Why a proof was refused, in the shape the dApp switches on. */
const PROOF_ERROR_CODE = {
  "invalid-signature": "INVALID_SIGNATURE",
  "address-mismatch": "ADDRESS_MISMATCH",
  "unsigned-address": "INVALID_ADDRESS",
  "unsupported-chain": "UNSUPPORTED_CHAIN",
} as const;

/**
 * An address must belong to the chain it claims and to the network this API serves: a
 * mainnet address on preprod is a mistake worth catching before anything is signed.
 */
function checkAddress(chain: Chain, address: string, network: Network): void {
  if (chain === "bitcoin") {
    // The key can be recovered, but not matched to a Bitcoin address without its encoding
    // (P2PKH, P2WPKH, P2TR): signing in with Bitcoin is P1.
    throw apiError(
      400,
      "UNSUPPORTED_CHAIN",
      "Signing in with a Bitcoin wallet is not available yet.",
    );
  }
  if (chain === "ethereum") {
    if (!/^0x[0-9a-fA-F]{40}$/.test(address)) {
      throw apiError(400, "INVALID_ADDRESS", "That is not an Ethereum address.");
    }
    return;
  }
  const prefix = network === "mainnet" ? "addr1" : "addr_test1";
  if (!address.startsWith(prefix)) {
    throw apiError(
      400,
      "WRONG_NETWORK",
      `That wallet is not on ${network}. Switch it and connect again.`,
    );
  }
}

/**
 * Reads the challenge and marks it used in the same statement: of two verifies of one
 * challenge, only one finds it unused, so a replay cannot pass. A failed verification burns
 * the challenge too — the dApp asks for a new one.
 */
async function consumeChallenge(db: Db, challengeId: string) {
  const [row] = await db
    .update(authChallenges)
    .set({ usedAt: new Date() })
    .where(
      and(
        eq(authChallenges.id, challengeId),
        isNull(authChallenges.usedAt),
        gt(authChallenges.expiresAt, new Date()),
      ),
    )
    .returning();
  if (!row) {
    throw apiError(
      400,
      "CHALLENGE_INVALID",
      "That sign-in request is unknown, expired or already used. Try again.",
    );
  }
  return row;
}

/** The user a wallet belongs to, for a key that a conflicting insert just proved is taken. */
async function walletOwner(db: Pick<Db, "select">, chain: Chain, key: string): Promise<string> {
  const [owner] = await db
    .select({ userId: userWallets.userId })
    .from(userWallets)
    .where(and(eq(userWallets.chain, chain), eq(userWallets.key, key)));
  if (!owner) throw new Error("the wallet conflicted but is not there");
  return owner.userId;
}

/** Checks the proof against the challenge it belongs to, and returns the key that signed. */
async function keyOf(
  challenge: { chain: Chain; address: string; message: string },
  proof: VerifyRequest["proof"],
): Promise<string> {
  if (proof.chain !== challenge.chain) {
    throw apiError(400, "CHAIN_MISMATCH", "That signature is not of the chain you asked for.");
  }
  try {
    const { key } = await verifyProof({
      message: challenge.message,
      address: challenge.address,
      proof,
    });
    return key;
  } catch (error) {
    if (error instanceof ProofError) {
      throw apiError(401, PROOF_ERROR_CODE[error.reason], "That signature does not prove the key.");
    }
    throw error;
  }
}

export const authRoutes: FastifyPluginAsyncTypebox<{
  network: Network;
  /** Named in the message, so a signature collected elsewhere is of no use here. */
  domain: string;
  secureCookie: boolean;
}> = async (app, opts) => {
  const db = app.db;

  app.post(
    "/api/auth/challenge",
    { schema: { body: ChallengeRequest, response: { 200: Challenge } } },
    async ({ body }) => {
      checkAddress(body.chain, body.address, opts.network);
      const issuedAt = new Date();
      const expiresAt = new Date(issuedAt.getTime() + CHALLENGE_TTL_MS);
      const nonce = newNonce();
      const message = signInMessage({
        domain: opts.domain,
        chain: body.chain,
        address: body.address,
        nonce,
        issuedAt,
        expiresAt,
      });
      const [row] = await db
        .insert(authChallenges)
        .values({ chain: body.chain, address: body.address, nonce, message, expiresAt })
        .returning();
      if (!row) throw new Error("the challenge was not stored");
      return { challengeId: row.id, message, expiresAt: expiresAt.toISOString() };
    },
  );

  app.post(
    "/api/auth/verify",
    { schema: { body: VerifyRequest, response: { 200: SessionUser } } },
    async ({ body }, reply) => {
      const challenge = await consumeChallenge(db, body.challengeId);
      const key = await keyOf(challenge, body.proof);

      const userId = await db.transaction(async (tx) => {
        const [known] = await tx
          .select()
          .from(userWallets)
          .where(and(eq(userWallets.chain, challenge.chain), eq(userWallets.key, key)));
        if (known) {
          // The same key can show up at a new address of the same wallet.
          if (known.address !== challenge.address) {
            await tx
              .update(userWallets)
              .set({ address: challenge.address })
              .where(eq(userWallets.id, known.id));
          }
          return known.userId;
        }
        const [user] = await tx.insert(users).values({}).returning();
        if (!user) throw new Error("the user was not created");
        const [wallet] = await tx
          .insert(userWallets)
          .values({ userId: user.id, chain: challenge.chain, address: challenge.address, key })
          .onConflictDoNothing({ target: [userWallets.chain, userWallets.key] })
          .returning();
        if (wallet) return user.id;
        // Another verify of the same new key (two tabs, a double click) created it first.
        // Postgres waited for it to commit, so it is visible now: its user is the user.
        await tx.delete(users).where(eq(users.id, user.id));
        return walletOwner(tx, challenge.chain, key);
      });

      const token = await createSession(db, userId);
      reply.setCookie(SESSION_COOKIE, token, cookieOptions(opts.secureCookie));
      return sessionUser(db, userId);
    },
  );

  // A second wallet for the user who is already signed in: MetaMask to approve, Eternl to
  // receive salary (PRD R1). Same proof, attached to the session instead of a new user.
  app.post(
    "/api/auth/link",
    {
      preHandler: app.requireSession,
      schema: { body: VerifyRequest, response: { 200: SessionUser } },
    },
    async (request) => {
      const userId = sessionUserId(request);
      const challenge = await consumeChallenge(db, request.body.challengeId);
      const key = await keyOf(challenge, request.body.proof);

      // Insert first and look only on a conflict: of two links of one key at once, one
      // inserts and the other finds its row, instead of both reading "free" and one failing.
      const [inserted] = await db
        .insert(userWallets)
        .values({ userId, chain: challenge.chain, address: challenge.address, key })
        .onConflictDoNothing({ target: [userWallets.chain, userWallets.key] })
        .returning();
      if (!inserted && (await walletOwner(db, challenge.chain, key)) !== userId) {
        throw apiError(409, "WALLET_TAKEN", "That wallet already belongs to another account.");
      }
      return sessionUser(db, userId);
    },
  );

  app.get(
    "/api/auth/me",
    { preHandler: app.requireSession, schema: { response: { 200: SessionUser } } },
    async (request) => sessionUser(db, sessionUserId(request)),
  );

  app.post("/api/auth/logout", async (request, reply) => {
    const token = request.cookies[SESSION_COOKIE];
    if (token) await destroySession(db, token);
    reply.clearCookie(SESSION_COOKIE, { path: "/" });
    return reply.code(204).send();
  });
};
