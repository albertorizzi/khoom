import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { DevnetProvider, demeterUrl, providerConfig } from "../src/node.js";

describe("DevnetProvider faucet top-up", () => {
  let server: Server | undefined;
  afterEach(() => {
    server?.closeAllConnections();
    server?.close();
    server = undefined;
  });

  /** A stand-in for Yaci's admin API; returns its base URL. */
  async function faucet(handle: (req: IncomingMessage, body: string, res: ServerResponse) => void) {
    server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => handle(req, body, res));
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  it("gives up on a faucet that never answers, so the caller can retry", async () => {
    // Yaci answers a top-up once its transaction is in a block; a stuck one never answers.
    const adminUrl = await faucet(() => {});
    const provider = new DevnetProvider("http://127.0.0.1:1/api/v1/", adminUrl, 200);
    const started = Date.now();
    await expect(provider.addressTopup("addr_test1x", "10")).rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it("asks for the amount in ADA and reports a refusal", async () => {
    const requests: { url?: string; body: string }[] = [];
    const adminUrl = await faucet((req, body, res) => {
      requests.push({ url: req.url, body });
      const ok = requests.length === 1;
      res.writeHead(ok ? 200 : 500, { "content-type": "application/json" });
      res.end(JSON.stringify({ status: ok, message: ok ? "Topup successful" : "Topup failed" }));
    });
    const provider = new DevnetProvider("http://127.0.0.1:1/api/v1/", `${adminUrl}/`);
    await provider.addressTopup("addr_test1x", "10");
    expect(requests[0]).toEqual({
      url: "/local-cluster/api/addresses/topup",
      body: JSON.stringify({ address: "addr_test1x", adaAmount: 10 }),
    });
    await expect(provider.addressTopup("addr_test1x", "10")).rejects.toThrow(/Topup failed/);
  });
});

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
