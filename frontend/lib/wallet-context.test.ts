import { describe, expect, it } from "vitest";
import { errorMessage } from "./errors";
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
    const error = await collectWalletContext({ ...full, getCollateral: async () => [] }).catch(
      (error: unknown) => error,
    );
    expect(errorMessage(error)).toMatch(/5 ADA as collateral/);
    expect(errorMessage(error)).toMatch(/wait for confirmation/);
  });

  it("reads fresh payer inputs after Lace creates collateral", async () => {
    let utxos = ["old-input"];
    const context = await collectWalletContext({
      ...full,
      getCollateral: async () => {
        await Promise.resolve();
        utxos = ["new-change"];
        return ["new-collateral"];
      },
      getUtxos: async () => utxos,
    });
    expect(context.utxos).toEqual(["new-change"]);
    expect(context.collateral).toEqual(["new-collateral"]);
  });

  it("refuses an empty wallet", async () => {
    await expect(collectWalletContext({ ...full, getUtxos: async () => [] })).rejects.toThrow(
      /UTxO/,
    );
  });
});
