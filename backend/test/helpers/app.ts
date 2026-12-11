// A whole API on a throwaway database: PGlite in memory, with the migrations applied. No
// Docker, no DATABASE_URL, nothing shared between test files.
import { buildApp } from "../../src/app.ts";
import type { Chain } from "../../src/chain/provider.ts";
import { createDb } from "../../src/db/client.ts";

export async function testApp(
  env: { CORS_ORIGINS?: string; CARDANO_NETWORK?: "preprod" | "mainnet"; chain?: Chain } = {},
) {
  const { db, migrate, close } = createDb({ dataDir: "memory://" });
  await migrate();
  const app = await buildApp({
    env: {
      CORS_ORIGINS: env.CORS_ORIGINS ?? "http://localhost:3000",
      CARDANO_NETWORK: env.CARDANO_NETWORK ?? "preprod",
    },
    db,
    chain: env.chain ?? null,
  });
  return {
    app,
    db,
    async [Symbol.asyncDispose]() {
      await app.close();
      await close();
    },
  };
}
