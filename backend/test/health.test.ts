import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";

describe("GET /api/health", () => {
  it("reports the configured network", async () => {
    const app = await buildApp({
      CORS_ORIGINS: "http://localhost:3000",
      CARDANO_NETWORK: "preprod",
    });
    const res = await app.inject({ method: "GET", url: "/api/health" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, network: "preprod" });
  });
});
