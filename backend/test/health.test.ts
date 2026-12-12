import { ApiError, Health } from "@khoom/model";
import { Value } from "typebox/value";
import { describe, expect, it } from "vitest";
import { testApp } from "./helpers/app.ts";

const build = async () => (await testApp()).app;

describe("GET /api/health", () => {
  it("reports the configured network", async () => {
    const app = await build();
    const res = await app.inject({ method: "GET", url: "/api/health" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, network: "preprod" });
    expect(Value.Check(Health, res.json())).toBe(true);
  });
});

describe("browser requests", () => {
  it.each(["PATCH", "DELETE"])(
    "allows authenticated %s preflight requests from the dApp",
    async (method) => {
      await using harness = await testApp();
      const origin = "http://localhost:3000";
      const res = await harness.app.inject({
        method: "OPTIONS",
        url: "/api/organizations/00000000-0000-4000-8000-000000000001/members/00000000-0000-4000-8000-000000000002",
        headers: {
          origin,
          "access-control-request-method": method,
          "access-control-request-headers": "content-type",
        },
      });
      expect(res.statusCode).toBe(204);
      expect(res.headers["access-control-allow-origin"]).toBe(origin);
      expect(res.headers["access-control-allow-credentials"]).toBe("true");
      const allowedMethods = String(res.headers["access-control-allow-methods"])
        .split(",")
        .map((value) => value.trim());
      expect(allowedMethods).toContain(method);
      expect(res.headers["access-control-allow-headers"]).toBe("content-type");
    },
  );

  it("keeps other origins outside the allowed dApp origins", async () => {
    await using harness = await testApp();
    const res = await harness.app.inject({
      method: "OPTIONS",
      url: "/api/organizations",
      headers: {
        origin: "https://unrelated.example",
        "access-control-request-method": "PATCH",
        "access-control-request-headers": "content-type",
      },
    });
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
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
