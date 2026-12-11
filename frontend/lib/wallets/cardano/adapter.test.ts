import { afterEach, describe, expect, it, vi } from "vitest";
import type { WalletEntry } from "../types";

const entry: WalletEntry = {
  id: "cardano:eternl",
  chain: "cardano",
  name: "Eternl",
  installed: true,
};
const ADDRESS =
  "addr_test1qz2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzer3jcu5d8ps7zex2k2xt3uqxgjqnnj83ws8lhrn648jjxtwq2ytjqp";

/** A Mesh `BrowserWallet` stand-in: only what the adapter touches. */
function stubMesh(instance: Record<string, unknown>) {
  vi.doMock("@meshsdk/core", () => ({
    BrowserWallet: {
      enable: async () => ({
        getNetworkId: async () => 0,
        getUsedAddresses: async () => [ADDRESS],
        getChangeAddress: async () => ADDRESS,
        walletInstance: instance,
      }),
    },
    deserializeAddress: () => ({ pubKeyHash: "ab".repeat(28) }),
  }));
}

async function connect(instance: Record<string, unknown>) {
  vi.resetModules();
  stubMesh(instance);
  vi.stubGlobal("window", { cardano: { eternl: { isEnabled: async () => true } } });
  const { cardanoAdapter } = await import("./adapter");
  return cardanoAdapter.connect(entry);
}

afterEach(() => {
  vi.doUnmock("@meshsdk/core");
  vi.unstubAllGlobals();
});

describe("Cardano wallet context reads", () => {
  it("returns raw UTxO CBOR and the bech32 change address", async () => {
    const w = await connect({ getUtxos: async () => ["aa", "bb"] });
    expect(await w.getUtxos?.()).toEqual(["aa", "bb"]);
    expect(await w.getChangeAddress?.()).toBe(ADDRESS);
  });

  it("uses getCollateral when the wallet has it", async () => {
    const w = await connect({ getCollateral: async () => ["cc"] });
    expect(await w.getCollateral?.()).toEqual(["cc"]);
  });

  it("falls back to experimental.getCollateral when the first call throws", async () => {
    const w = await connect({
      getCollateral: async () => {
        throw new Error("not implemented");
      },
      experimental: { getCollateral: async () => ["dd"] },
    });
    expect(await w.getCollateral?.()).toEqual(["dd"]);
  });

  it("uses experimental.getCollateral when it is the only one", async () => {
    const w = await connect({ experimental: { getCollateral: async () => ["ee"] } });
    expect(await w.getCollateral?.()).toEqual(["ee"]);
  });

  it("returns [] when the wallet has neither", async () => {
    const w = await connect({});
    expect(await w.getCollateral?.()).toEqual([]);
  });

  it("does not hide a refusal as 'no collateral'", async () => {
    const w = await connect({
      getCollateral: async () => {
        throw { code: -3, info: "user declined" };
      },
    });
    await expect(w.getCollateral?.()).rejects.toMatchObject({
      name: "WalletError",
      reason: "refused",
    });
  });
});
