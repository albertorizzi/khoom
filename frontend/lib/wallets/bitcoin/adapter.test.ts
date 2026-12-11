import { afterEach, describe, expect, it, vi } from "vitest";
import { sameWalletAddress, type WalletEntry } from "../types";
import { bitcoinAdapter } from "./adapter";

const ADDRESS = "3JvL6Ymt8MVWiCNHC7oWU6nLeHNJKLZGLN";
const KEY = "0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798";
const entry = (key: string): WalletEntry => ({
  id: `btc:${key}`,
  chain: "btc",
  name: key,
  installed: true,
});

function unisat() {
  const provider = {
    requestAccounts: vi.fn().mockResolvedValue([ADDRESS]),
    getAccounts: vi.fn().mockResolvedValue([ADDRESS]),
    getPublicKey: vi.fn().mockResolvedValue(KEY),
    signMessage: vi.fn().mockResolvedValue("signed-message"),
  };
  vi.stubGlobal("window", { unisat: provider });
  return provider;
}

function xverse() {
  const payment = { address: ADDRESS, publicKey: KEY, purpose: "payment" };
  const ordinals = { address: "bc1p-ordinals", publicKey: "another-key", purpose: "ordinals" };
  const request = vi.fn(async (method: string) =>
    method === "signMessage"
      ? { result: { signature: "signed-message", address: ADDRESS } }
      : { result: { addresses: [ordinals, payment] } },
  );
  vi.stubGlobal("window", { XverseProviders: { BitcoinProvider: { request } } });
  return { request, payment };
}

afterEach(() => vi.unstubAllGlobals());

describe("Bitcoin browser wallets", () => {
  it("connects Unisat and asks it to sign the exact message as ECDSA", async () => {
    const provider = unisat();
    const wallet = await bitcoinAdapter.connect(entry("unisat"));
    expect(provider.requestAccounts).toHaveBeenCalledOnce();
    expect(await wallet.signMessage("a challenge\nwith a nonce")).toEqual({
      chain: "btc",
      signature: "signed-message",
    });
    expect(provider.signMessage).toHaveBeenCalledWith("a challenge\nwith a nonce", "ecdsa");
    provider.getAccounts.mockResolvedValue(["another-account"]);
    await expect(wallet.signMessage("never sign")).rejects.toMatchObject({ reason: "no-address" });
    expect(provider.signMessage).toHaveBeenCalledTimes(1);
  });

  it("restores Unisat without prompting, including after permissions are revoked", async () => {
    const provider = unisat();
    expect(await bitcoinAdapter.restore(entry("unisat"))).not.toBeNull();
    expect(provider.requestAccounts).not.toHaveBeenCalled();
    expect(provider.signMessage).not.toHaveBeenCalled();
    provider.getAccounts.mockResolvedValue([]);
    expect(await bitcoinAdapter.restore(entry("unisat"))).toBeNull();
  });

  it("connects Xverse's payment key, never its Ordinals key, and explicitly requests ECDSA", async () => {
    const { request } = xverse();
    const wallet = await bitcoinAdapter.connect(entry("xverse"));
    expect(wallet.address).toBe(ADDRESS);
    expect(wallet.publicKeyOrHash).toBe(KEY);
    expect(request).toHaveBeenCalledWith("wallet_connect", { addresses: ["payment"] });
    expect(await wallet.signMessage("exact backend message")).toEqual({
      chain: "btc",
      signature: "signed-message",
    });
    expect(request.mock.calls.map(([method]) => method)).toEqual(["wallet_connect", "signMessage"]);
    expect(request).toHaveBeenCalledWith("signMessage", {
      address: ADDRESS,
      message: "exact backend message",
      protocol: "ECDSA",
    });
  });

  it("restores Xverse silently and binds signing to the original payment address", async () => {
    const { request, payment } = xverse();
    const wallet = await bitcoinAdapter.restore(entry("xverse"));
    expect(wallet).not.toBeNull();
    if (!wallet) throw new Error("Xverse did not restore");
    expect(request.mock.calls.map(([method]) => method)).toEqual(["wallet_getAccount"]);
    expect(request).toHaveBeenCalledWith("wallet_getAccount", null);
    payment.address = "different-account";
    await wallet.signMessage("sign for the original key");
    expect(request).toHaveBeenLastCalledWith("signMessage", {
      address: ADDRESS,
      message: "sign for the original key",
      protocol: "ECDSA",
    });
  });

  it("maps Xverse refusals and expired permissions without reopening a connection", async () => {
    const request = vi
      .fn()
      .mockResolvedValue({ error: { code: -32000, message: "User rejected" } });
    vi.stubGlobal("window", { XverseProviders: { BitcoinProvider: { request } } });
    await expect(bitcoinAdapter.connect(entry("xverse"))).rejects.toMatchObject({
      reason: "refused",
    });
    request.mockClear();
    expect(await bitcoinAdapter.restore(entry("xverse"))).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith("wallet_getAccount", null);
  });

  it("refuses an Xverse signature response naming another account", async () => {
    const { request } = xverse();
    const wallet = await bitcoinAdapter.connect(entry("xverse"));
    request.mockResolvedValueOnce({
      result: { signature: "signed-message", address: "another-account" },
    });
    await expect(wallet.signMessage("exact backend message")).rejects.toMatchObject({
      reason: "no-address",
    });
  });

  it("explains unsupported Taproot addresses and handles missing extensions", async () => {
    const provider = unisat();
    provider.requestAccounts.mockResolvedValue(["bc1p-taproot"]);
    await expect(bitcoinAdapter.connect(entry("unisat"))).rejects.toMatchObject({
      reason: "unsupported-address",
    });
    expect(provider.signMessage).not.toHaveBeenCalled();
    vi.stubGlobal("window", {});
    await expect(bitcoinAdapter.connect(entry("xverse"))).rejects.toMatchObject({
      reason: "not-installed",
    });
  });

  it("discovers both providers without asking for access or signatures", async () => {
    const provider = unisat();
    const request = vi.fn();
    window.XverseProviders = { BitcoinProvider: { request } };
    const wallets = await bitcoinAdapter.discover();
    expect(wallets.filter((wallet) => wallet.installed).map((wallet) => wallet.id)).toEqual([
      "btc:unisat",
      "btc:xverse",
    ]);
    expect(provider.requestAccounts).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });

  it("keeps Base58 case sensitive while accepting uppercase Bech32", () => {
    expect(sameWalletAddress("btc", ADDRESS, ADDRESS.toLowerCase())).toBe(false);
    expect(sameWalletAddress("btc", "bc1qexample", "BC1QEXAMPLE")).toBe(true);
  });
});
