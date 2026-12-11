import { describe, expect, it } from "vitest";
import { collectWalletContext } from "./wallet-context";
import { type ConnectedWallet, WalletError } from "./wallets/types";

const base: ConnectedWallet = {
  entry: { id: "cardano:eternl", chain: "cardano", name: "Eternl", installed: true },
  address: "addr_test1qz",
  signMessage: async () => ({ chain: "cardano", signature: "", key: "" }),
};

const full: ConnectedWallet = {
  ...base,
  getChangeAddress: async () => "addr_test1qchange",
  getUtxos: async () => ["8282aa"],
  getCollateral: async () => ["8282bb"],
};

describe("collectWalletContext", () => {
  it("returns the change address, UTxOs and collateral unchanged", async () => {
    await expect(collectWalletContext(full)).resolves.toEqual({
      changeAddress: "addr_test1qchange",
      utxos: ["8282aa"],
      collateral: ["8282bb"],
    });
  });

  it("refuses a wallet that cannot read them (not Cardano)", async () => {
    await expect(collectWalletContext(base)).rejects.toThrow(WalletError);
  });

  it("tells the user to set collateral when there is none", async () => {
    await expect(collectWalletContext({ ...full, getCollateral: async () => [] })).rejects.toThrow(
      /collateral/i,
    );
  });

  it("refuses an empty wallet", async () => {
    await expect(collectWalletContext({ ...full, getUtxos: async () => [] })).rejects.toThrow(
      /UTxO/,
    );
  });
});
