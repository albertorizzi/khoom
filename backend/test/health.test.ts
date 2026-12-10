import { ApiError, Health } from "@khoom/model";
import { Value } from "typebox/value";
import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";

const build = () => buildApp({ CORS_ORIGINS: "http://localhost:3000", CARDANO_NETWORK: "preprod" });

describe("GET /api/health", () => {
  it("reports the configured network", async () => {
    const app = await build();
    const res = await app.inject({ method: "GET", url: "/api/health" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, network: "preprod" });
    expect(Value.Check(Health, res.json())).toBe(true);
  });
});

describe("error handler", () => {
  it("answers an unknown route with an ApiError body", async () => {
    const app = await build();
    const res = await app.inject({ method: "GET", url: "/api/nope" });
    expect(res.statusCode).toBe(404);
    expect(Value.Check(ApiError, res.json())).toBe(true);
    expect(res.json().code).toBe("NOT_FOUND");
  });

  it("hides what a failure of ours was", async () => {
    const app = await build();
    app.get("/api/boom", async () => {
      throw new Error("connection string: postgres://secret");
    });
    const res = await app.inject({ method: "GET", url: "/api/boom" });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ code: "INTERNAL_ERROR", message: "Internal server error." });
  });
});
