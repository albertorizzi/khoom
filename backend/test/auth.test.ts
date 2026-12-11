// Sign-in: what must pass, and the five ways in which it must fail (PRD R1).
import type { Challenge, SessionUser } from "@khoom/model";
import {
  bitcoinWalletSign,
  ethereumAddress,
  ethereumWalletSign,
  publicKeyFor,
} from "@khoom/off-chain";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { describe, expect, it } from "vitest";
import { authChallenges } from "../src/db/schema.ts";
import { testApp } from "./helpers/app.ts";
import { BTC_ADDRESS, BTC_KEY, signInEthereum } from "./helpers/auth.ts";

const key = (byte: string) => Uint8Array.from(Buffer.from(byte.repeat(32), "hex"));

const ALICE = key("11");
const BOB = key("22");
const addressOf = (k: Uint8Array) => ethereumAddress(publicKeyFor("ethereum", k));

async function challenge(app: FastifyInstance, address: string) {
  const res = await app.inject({
    method: "POST",
    url: "/api/auth/challenge",
    payload: { chain: "ethereum", address },
  });
  expect(res.statusCode).toBe(200);
  return res.json() as Challenge;
}

/** The whole flow, as the dApp runs it: challenge, sign in the wallet, verify. */
async function signIn(app: FastifyInstance, signer: Uint8Array, as = signer) {
  const address = addressOf(as);
  const { challengeId, message } = await challenge(app, address);
  return app.inject({
    method: "POST",
    url: "/api/auth/verify",
    payload: {
      challengeId,
      proof: { chain: "ethereum", signature: ethereumWalletSign(signer, message) },
    },
  });
}

const cookieOf = (res: { cookies: { name: string; value: string }[] }) =>
  res.cookies.find((c) => c.name === "khoom_session");

describe("POST /api/auth/challenge", () => {
  it("names the address and a fresh nonce in the message to sign", async () => {
    await using harness = await testApp();
    const address = addressOf(ALICE);
    const first = await challenge(harness.app, address);
    const second = await challenge(harness.app, address);

    expect(first.message).toContain(address);
    expect(first.message).toContain("localhost:3000");
    expect(first.message).not.toBe(second.message);
    expect(Date.parse(first.expiresAt)).toBeGreaterThan(Date.now());
  });

  it("refuses a Cardano address of another network", async () => {
    await using harness = await testApp();
    const res = await harness.app.inject({
      method: "POST",
      url: "/api/auth/challenge",
      payload: { chain: "cardano", address: `addr1${"q".repeat(50)}` },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe("WRONG_NETWORK");
  });

  it("refuses something that is not an Ethereum address", async () => {
    await using harness = await testApp();
    const res = await harness.app.inject({
      method: "POST",
      url: "/api/auth/challenge",
      payload: { chain: "ethereum", address: "0xnothex" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("refuses an unsupported Bitcoin address before asking for a signature", async () => {
    await using harness = await testApp();
    const res = await harness.app.inject({
      method: "POST",
      url: "/api/auth/challenge",
      payload: { chain: "bitcoin", address: `bc1p${"q".repeat(58)}` },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe("INVALID_ADDRESS");
  });
});

describe("POST /api/auth/verify", () => {
  it("opens a session and stores the public key the account will list", async () => {
    await using harness = await testApp();
    const res = await signIn(harness.app, ALICE);
    expect(res.statusCode).toBe(200);

    const body = res.json() as SessionUser;
    expect(body.wallets).toEqual([
      {
        chain: "ethereum",
        address: addressOf(ALICE),
        key: publicKeyFor("ethereum", ALICE),
        createdAt: expect.any(String),
      },
    ]);

    const cookie = cookieOf(res);
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: "Lax", path: "/" });
    expect(cookie?.value).not.toBe("");
  });

  it("gives the same user to the same key, signing in twice", async () => {
    await using harness = await testApp();
    const first = await signIn(harness.app, ALICE);
    const second = await signIn(harness.app, ALICE);
    expect(second.json().userId).toBe(first.json().userId);
  });

  // Two tabs, or a double click: two challenges for one new wallet, verified at once.
  it("gives one user to a new key signing in twice at once", async () => {
    await using harness = await testApp();
    const challenges = [
      await challenge(harness.app, addressOf(ALICE)),
      await challenge(harness.app, addressOf(ALICE)),
    ];
    const responses = await Promise.all(
      challenges.map(({ challengeId, message }) =>
        harness.app.inject({
          method: "POST",
          url: "/api/auth/verify",
          payload: {
            challengeId,
            proof: { chain: "ethereum", signature: ethereumWalletSign(ALICE, message) },
          },
        }),
      ),
    );
    expect(responses.map((r) => r.statusCode)).toEqual([200, 200]);
    expect(new Set(responses.map((r) => r.json().userId)).size).toBe(1);
  });

  it("refuses a signature by another key", async () => {
    await using harness = await testApp();
    const res = await signIn(harness.app, BOB, ALICE);
    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe("ADDRESS_MISMATCH");
    expect(cookieOf(res)).toBeUndefined();
  });

  it("refuses a challenge that was already used", async () => {
    await using harness = await testApp();
    const address = addressOf(ALICE);
    const { challengeId, message } = await challenge(harness.app, address);
    const payload = {
      challengeId,
      proof: { chain: "ethereum", signature: ethereumWalletSign(ALICE, message) },
    };
    const first = await harness.app.inject({ method: "POST", url: "/api/auth/verify", payload });
    const replay = await harness.app.inject({ method: "POST", url: "/api/auth/verify", payload });

    expect(first.statusCode).toBe(200);
    expect(replay.statusCode).toBe(400);
    expect(replay.json().code).toBe("CHALLENGE_INVALID");
  });

  it("refuses an expired challenge", async () => {
    await using harness = await testApp();
    const address = addressOf(ALICE);
    const { challengeId, message } = await challenge(harness.app, address);
    await harness.db
      .update(authChallenges)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(authChallenges.id, challengeId));

    const res = await harness.app.inject({
      method: "POST",
      url: "/api/auth/verify",
      payload: {
        challengeId,
        proof: { chain: "ethereum", signature: ethereumWalletSign(ALICE, message) },
      },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe("CHALLENGE_INVALID");
  });

  it("refuses a challenge that does not exist", async () => {
    await using harness = await testApp();
    const res = await harness.app.inject({
      method: "POST",
      url: "/api/auth/verify",
      payload: {
        challengeId: "00000000-0000-4000-8000-000000000000",
        proof: { chain: "ethereum", signature: `0x${"1".repeat(130)}` },
      },
    });
    expect(res.statusCode).toBe(400);
  });

  it("refuses a proof of another chain than the challenge", async () => {
    await using harness = await testApp();
    const { challengeId } = await challenge(harness.app, addressOf(ALICE));
    const res = await harness.app.inject({
      method: "POST",
      url: "/api/auth/verify",
      payload: {
        challengeId,
        proof: { chain: "cardano", signature: "a1", key: "a2" },
      },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe("CHAIN_MISMATCH");
  });
});

describe("the session", () => {
  const me = (app: FastifyInstance, cookie?: string) =>
    app.inject({
      method: "GET",
      url: "/api/auth/me",
      headers: cookie ? { cookie } : undefined,
    });

  it("is what /me reads, and nothing else is", async () => {
    await using harness = await testApp();
    const token = cookieOf(await signIn(harness.app, ALICE))?.value;

    expect((await me(harness.app, `khoom_session=${token}`)).statusCode).toBe(200);
    expect((await me(harness.app)).statusCode).toBe(401);
    expect((await me(harness.app, "khoom_session=not-a-token")).statusCode).toBe(401);
    expect((await me(harness.app, `khoom_session=${token}x`)).statusCode).toBe(401);
  });

  it("ends with logout", async () => {
    await using harness = await testApp();
    const token = cookieOf(await signIn(harness.app, ALICE))?.value;
    const cookie = `khoom_session=${token}`;

    const out = await harness.app.inject({
      method: "POST",
      url: "/api/auth/logout",
      headers: { cookie },
    });
    expect(out.statusCode).toBe(204);
    expect((await me(harness.app, cookie)).statusCode).toBe(401);
  });
});

describe("POST /api/auth/link", () => {
  /**
   * Asks the challenge now and returns the request that links `wallet` to the user of
   * `token`, so two of them can be sent at the same moment.
   */
  async function link(app: FastifyInstance, token: string | undefined, wallet: Uint8Array) {
    const { challengeId, message } = await challenge(app, addressOf(wallet));
    return () =>
      app.inject({
        method: "POST",
        url: "/api/auth/link",
        headers: { cookie: `khoom_session=${token}` },
        payload: {
          challengeId,
          proof: { chain: "ethereum", signature: ethereumWalletSign(wallet, message) },
        },
      });
  }

  it("links a wallet once when asked twice at once", async () => {
    await using harness = await testApp();
    const token = cookieOf(await signIn(harness.app, ALICE))?.value;
    const requests = [await link(harness.app, token, BOB), await link(harness.app, token, BOB)];
    const responses = await Promise.all(requests.map((send) => send()));
    expect(responses.map((r) => r.statusCode)).toEqual([200, 200]);
    for (const r of responses) expect((r.json() as SessionUser).wallets).toHaveLength(2);
  });

  it("gives a wallet to one of two users linking it at once, and refuses the other", async () => {
    await using harness = await testApp();
    const alice = cookieOf(await signIn(harness.app, ALICE))?.value;
    const carol = cookieOf(await signIn(harness.app, key("33")))?.value;
    const requests = [await link(harness.app, alice, BOB), await link(harness.app, carol, BOB)];
    const results = await Promise.all(requests.map((send) => send()));
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect(results.find((r) => r.statusCode === 409)?.json().code).toBe("WALLET_TAKEN");
  });

  it("adds a second wallet to the user who is signed in", async () => {
    await using harness = await testApp();
    const token = cookieOf(await signIn(harness.app, ALICE))?.value;
    const address = addressOf(BOB);
    const { challengeId, message } = await challenge(harness.app, address);

    const res = await harness.app.inject({
      method: "POST",
      url: "/api/auth/link",
      headers: { cookie: `khoom_session=${token}` },
      payload: {
        challengeId,
        proof: { chain: "ethereum", signature: ethereumWalletSign(BOB, message) },
      },
    });
    expect(res.statusCode).toBe(200);
    expect((res.json() as SessionUser).wallets).toHaveLength(2);
  });

  it("needs a session", async () => {
    await using harness = await testApp();
    const { challengeId, message } = await challenge(harness.app, addressOf(BOB));
    const res = await harness.app.inject({
      method: "POST",
      url: "/api/auth/link",
      payload: {
        challengeId,
        proof: { chain: "ethereum", signature: ethereumWalletSign(BOB, message) },
      },
    });
    expect(res.statusCode).toBe(401);
  });

  it("refuses a wallet that is already someone else's", async () => {
    await using harness = await testApp();
    await signIn(harness.app, BOB);
    const token = cookieOf(await signIn(harness.app, ALICE))?.value;
    const { challengeId, message } = await challenge(harness.app, addressOf(BOB));

    const res = await harness.app.inject({
      method: "POST",
      url: "/api/auth/link",
      headers: { cookie: `khoom_session=${token}` },
      payload: {
        challengeId,
        proof: { chain: "ethereum", signature: ethereumWalletSign(BOB, message) },
      },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe("WALLET_TAKEN");
  });
});

describe("Bitcoin authentication", () => {
  it("proves a long challenge, opens a session with the recovered key, and refuses replay", async () => {
    await using harness = await testApp();
    const issued = await harness.app.inject({
      method: "POST",
      url: "/api/auth/challenge",
      payload: { chain: "bitcoin", address: BTC_ADDRESS.toUpperCase() },
    });
    expect(issued.statusCode).toBe(200);
    const { challengeId, message } = issued.json() as Challenge;
    expect(Buffer.byteLength(message)).toBeGreaterThan(252);
    expect(message).toContain(BTC_ADDRESS);
    const payload = {
      challengeId,
      proof: { chain: "bitcoin", signature: bitcoinWalletSign(BTC_KEY, message) },
    };
    const res = await harness.app.inject({ method: "POST", url: "/api/auth/verify", payload });
    expect(res.statusCode).toBe(200);
    expect(res.json().wallets[0]).toMatchObject({
      chain: "bitcoin",
      address: BTC_ADDRESS,
      key: publicKeyFor("bitcoin", BTC_KEY),
    });
    expect(cookieOf(res)).toMatchObject({ httpOnly: true });
    const replay = await harness.app.inject({ method: "POST", url: "/api/auth/verify", payload });
    expect(replay.json().code).toBe("CHALLENGE_INVALID");
  });

  it("links a Bitcoin wallet to the existing user and refuses an impersonated address", async () => {
    await using harness = await testApp();
    const cookie = await signInEthereum(harness.app, ALICE);
    const issue = () =>
      harness.app.inject({
        method: "POST",
        url: "/api/auth/challenge",
        payload: { chain: "bitcoin", address: BTC_ADDRESS },
      });
    const bad = (await issue()).json() as Challenge;
    const refused = await harness.app.inject({
      method: "POST",
      url: "/api/auth/link",
      headers: { cookie },
      payload: {
        challengeId: bad.challengeId,
        proof: { chain: "bitcoin", signature: bitcoinWalletSign(BOB, bad.message) },
      },
    });
    expect(refused.statusCode).toBe(401);
    expect(refused.json().code).toBe("ADDRESS_MISMATCH");
    const good = (await issue()).json() as Challenge;
    const linked = await harness.app.inject({
      method: "POST",
      url: "/api/auth/link",
      headers: { cookie },
      payload: {
        challengeId: good.challengeId,
        proof: { chain: "bitcoin", signature: bitcoinWalletSign(BTC_KEY, good.message) },
      },
    });
    expect(linked.statusCode).toBe(200);
    expect(
      linked
        .json()
        .wallets.map((w: { chain: string }) => w.chain)
        .sort(),
    ).toEqual(["bitcoin", "ethereum"]);
  });
});
