// How a token's amounts are written: read from what the indexer says of it (CIP-68 datum, then
// the token registry), with the operator's list as the last resort, and served to the screens.
import type { AssetInfo } from "@khoom/model";
import { cardanoTestWallet } from "@khoom/off-chain";
import { describe, expect, it } from "vitest";
import { assetInfoFromIndexer, resolveAssetInfo } from "../src/chain/assets.ts";
import { testApp } from "./helpers/app.ts";
import { MNEMONIC_A, signInCardano } from "./helpers/auth.ts";
import { fakeChain } from "./helpers/chain.ts";

const USDM = "e675b46e4d2242c991a8932a99db3044e80515ae14b4c4ccf6b3f4c90014df10745553444d";
const OLD = `${"ab".repeat(28)}4f4c44`;

describe("an asset's decimals, from the indexer's answer", () => {
  it("reads a CIP-68 fungible token's reference datum", () => {
    // Demeter's answer for preprod tUSDM, trimmed.
    const answer = {
      asset: USDM,
      metadata: null,
      onchain_metadata: { decimals: 6, name: "USDM Stablecoin", ticker: "tUSDM" },
      onchain_metadata_standard: "CIP68v1",
    };
    expect(assetInfoFromIndexer(USDM, answer)).toEqual({
      unit: USDM,
      decimals: 6,
      ticker: "tUSDM",
      source: "cip68",
    });
  });

  it("falls back to the token registry for a token minted before CIP-68", () => {
    const answer = {
      onchain_metadata: null,
      onchain_metadata_standard: null,
      metadata: { decimals: 8, ticker: "OLD" },
    };
    expect(assetInfoFromIndexer(OLD, answer)).toMatchObject({
      decimals: 8,
      ticker: "OLD",
      source: "registry",
    });
  });

  it("ignores a decimals key in CIP-25 metadata, and anything out of range", () => {
    const cip25 = { onchain_metadata: { decimals: 6 }, onchain_metadata_standard: "CIP25v1" };
    expect(assetInfoFromIndexer(OLD, cip25)).toMatchObject({ decimals: 0, source: "none" });
    const silly = {
      onchain_metadata: { decimals: 40 },
      onchain_metadata_standard: "CIP68v1",
      metadata: { decimals: "2" },
    };
    expect(assetInfoFromIndexer(OLD, silly)).toMatchObject({ decimals: 2, source: "registry" });
    expect(assetInfoFromIndexer(OLD, null)).toMatchObject({ decimals: 0, source: "none" });
  });

  it("takes the operator's decimals only when the chain says nothing", async () => {
    const chain = fakeChain();
    chain.assetInfos.set(USDM, { unit: USDM, decimals: 6, ticker: "tUSDM", source: "cip68" });
    const configured = { [USDM]: 2, [OLD]: 4 };
    expect((await resolveAssetInfo(chain, configured, USDM)).decimals).toBe(6);
    expect(await resolveAssetInfo(chain, configured, OLD)).toMatchObject({
      decimals: 4,
      source: "registry",
    });
    expect((await resolveAssetInfo(chain, configured, "lovelace")).decimals).toBe(6);
  });
});

describe("GET /api/assets/:unit", () => {
  it("serves an asset's info to a signed-in user", async () => {
    const chain = fakeChain();
    chain.assetInfos.set(USDM, { unit: USDM, decimals: 6, ticker: "tUSDM", source: "cip68" });
    await using harness = await testApp({ chain });
    const { app } = harness;
    expect((await app.inject({ method: "GET", url: `/api/assets/${USDM}` })).statusCode).toBe(401);
    const cookie = await signInCardano(app, await cardanoTestWallet(MNEMONIC_A));
    const get = (unit: string) =>
      app.inject({ method: "GET", url: `/api/assets/${unit}`, headers: { cookie } });
    const res = await get(USDM);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<AssetInfo>()).toEqual({
      unit: USDM,
      decimals: 6,
      ticker: "tUSDM",
      source: "cip68",
    });
    expect((await get(OLD)).json<AssetInfo>()).toMatchObject({ decimals: 0, source: "none" });
    expect((await get("not-a-unit")).statusCode).toBe(400);
  });
});
