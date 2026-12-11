import { describe, expect, it } from "vitest";
import { demeterUrl, providerConfig } from "../src/node.js";

describe("providerConfig", () => {
  it("describes no provider without an indexer or a key", () => {
    expect(providerConfig({ network: "preprod" })).toBeNull();
    expect(providerConfig({ network: "preprod", indexerUrl: " ", demeterApiKey: "  " })).toBeNull();
  });

  it("points at Demeter for the network when only a key is set", () => {
    expect(providerConfig({ network: "preprod", demeterApiKey: "dmtr_abc" })).toEqual({
      kind: "blockfrost",
      url: demeterUrl("preprod", "dmtr_abc"),
    });
    expect(demeterUrl("preprod", "k")).toBe("https://k.cardano-preprod.blockfrost-m1.demeter.run/api/v0");
  });

  it("lets a local devnet win over Demeter", () => {
    expect(
      providerConfig({
        network: "preprod",
        demeterApiKey: "dmtr_abc",
        indexerUrl: "http://localhost:8080/api/v1/",
        yaciAdminUrl: "http://localhost:10000",
      }),
    ).toEqual({ kind: "yaci", url: "http://localhost:8080/api/v1/", adminUrl: "http://localhost:10000" });
  });
});
