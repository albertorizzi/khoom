// Signing in as a test wallet, the way the dApp does it: challenge, sign, verify. Returns the
// cookie header to send with later requests.
import type { Challenge } from "@khoom/model";
import {
  bitcoinWalletSign,
  type cardanoTestWallet,
  ethereumAddress,
  ethereumWalletSign,
  publicKeyFor,
} from "@khoom/off-chain";
import type { FastifyInstance } from "fastify";
import { expect } from "vitest";

export type CardanoTestWallet = Awaited<ReturnType<typeof cardanoTestWallet>>;

/** A 32-byte secp256k1 key made of one repeated byte: fixed, and obviously not a real one. */
export const ethKey = (byte: string) => Uint8Array.from(Buffer.from(byte.repeat(32), "hex"));
export const ethAddressOf = (key: Uint8Array) => ethereumAddress(publicKeyFor("ethereum", key));
export const ethPublicKeyOf = (key: Uint8Array) => publicKeyFor("ethereum", key);

/** Two fixed bip39 test vectors: nothing secret. */
export const MNEMONIC_A = `${"abandon ".repeat(23)}art`.split(" ");
export const MNEMONIC_B = `${"abandon ".repeat(11)}about`.split(" ");

export const BTC_KEY = Uint8Array.from([...new Array<number>(31).fill(0), 1]);
export const BTC_ADDRESS = "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4";

async function challenge(
  app: FastifyInstance,
  chain: "cardano" | "ethereum" | "bitcoin",
  address: string,
) {
  const res = await app.inject({
    method: "POST",
    url: "/api/auth/challenge",
    payload: { chain, address },
  });
  expect(res.statusCode).toBe(200);
  return res.json() as Challenge;
}

function sessionCookie(res: { statusCode: number; cookies: { name: string; value: string }[] }) {
  expect(res.statusCode).toBe(200);
  const cookie = res.cookies.find((c) => c.name === "khoom_session");
  if (!cookie) throw new Error("no session cookie");
  return `khoom_session=${cookie.value}`;
}

export async function signInEthereum(app: FastifyInstance, key: Uint8Array) {
  const { challengeId, message } = await challenge(app, "ethereum", ethAddressOf(key));
  const res = await app.inject({
    method: "POST",
    url: "/api/auth/verify",
    payload: {
      challengeId,
      proof: { chain: "ethereum", signature: ethereumWalletSign(key, message) },
    },
  });
  return sessionCookie(res);
}

export async function signInBitcoin(app: FastifyInstance, address = BTC_ADDRESS) {
  const { challengeId, message } = await challenge(app, "bitcoin", address);
  const res = await app.inject({
    method: "POST",
    url: "/api/auth/verify",
    payload: {
      challengeId,
      proof: { chain: "bitcoin", signature: bitcoinWalletSign(BTC_KEY, message) },
    },
  });
  return sessionCookie(res);
}

export async function signInCardano(
  app: FastifyInstance,
  wallet: CardanoTestWallet,
  address = wallet.address,
) {
  const { challengeId, message } = await challenge(app, "cardano", address);
  const res = await app.inject({
    method: "POST",
    url: "/api/auth/verify",
    payload: { challengeId, proof: { chain: "cardano", ...(await wallet.signData(message)) } },
  });
  return sessionCookie(res);
}
