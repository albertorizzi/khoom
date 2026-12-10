import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { renderVectors } from "../src/vectors.js";

// Test-only coupling: the Aiken tests read vectors produced here. If this
// fails, run `npm run vectors` and re-run the on-chain tests.
describe("shared test vectors", () => {
  it("on-chain lib/khoom/test_vectors.ak is up to date", async () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const path = resolve(here, "..", "..", "on-chain", "lib", "khoom", "test_vectors.ak");
    // `aiken fmt` may re-wrap the file: compare without whitespace.
    const squash = (s: string) => s.replace(/\s+/g, "");
    expect(squash(readFileSync(path, "utf-8"))).toBe(squash(await renderVectors()));
  });
});
