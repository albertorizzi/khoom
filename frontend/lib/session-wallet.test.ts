import type { UserWallet } from "@khoom/model";
import { describe, expect, it } from "vitest";
import { matchesUserWallet } from "./session-wallet";
import type { ConnectedWallet } from "./wallets/types";

const proved: UserWallet = {
  chain: "cardano",
  address: "addr_test1signedin",
  key: "ab".repeat(28),
  createdAt: "2026-12-11T00:00:00.000Z",
};

const connected: ConnectedWallet = {
  entry: { id: "cardano:eternl", chain: "cardano", name: "Eternl", installed: true },
  address: proved.address,
  publicKeyOrHash: proved.key,
  signMessage: async () => ({ chain: "cardano", signature: "", key: "" }),
};

describe("wallet and session identity", () => {
  it("detects a different account in the connected wallet", () => {
    expect(
      matchesUserWallet(
        {
          ...connected,
          address: "addr_test1other",
          publicKeyOrHash: "cd".repeat(28),
        },
        proved,
      ),
    ).toBe(false);
  });

  it("accepts a different Cardano address with the same payment key", () => {
    expect(
      matchesUserWallet(
        {
          ...connected,
          address: "addr_test1other",
          publicKeyOrHash: proved.key.toUpperCase(),
        },
        proved,
      ),
    ).toBe(true);
  });

  it("matches the proved address when a connection has no payment key", () => {
    expect(matchesUserWallet({ ...connected, publicKeyOrHash: undefined }, proved)).toBe(true);
  });

  it("accepts any linked wallet and rejects an unlinked one", () => {
    const wallets: UserWallet[] = [{ ...proved, chain: "ethereum", address: "0xabcdef" }, proved];
    expect(wallets.some((one) => matchesUserWallet(connected, one))).toBe(true);
    expect(wallets.slice(0, 1).some((one) => matchesUserWallet(connected, one))).toBe(false);
  });

  it("compares Ethereum addresses without case sensitivity", () => {
    const wallet = {
      ...connected,
      entry: { ...connected.entry, chain: "evm" as const },
      address: "0xAbCdEf",
    };
    expect(matchesUserWallet(wallet, { ...proved, chain: "ethereum", address: "0xabcdef" })).toBe(
      true,
    );
  });

  it("does not fold the case of Bitcoin Base58 addresses", () => {
    const wallet = {
      ...connected,
      entry: { ...connected.entry, chain: "btc" as const },
      address: "1ABCdefgh",
    };
    expect(matchesUserWallet(wallet, { ...proved, chain: "bitcoin", address: "1abcdefgh" })).toBe(
      false,
    );
  });
});
