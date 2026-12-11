import { buildApp } from "./app.ts";
import { createChainIfConfigured } from "./chain/provider.ts";
import { createDb } from "./db/client.ts";
import { loadEnv } from "./env.ts";
import { parseUsdTokens } from "./payroll/fee.ts";

const env = loadEnv();
// Migrations are applied at start-up, so `just frontend` needs no second command.
const { db, migrate } = createDb({ url: env.DATABASE_URL || undefined, dataDir: env.DATA_DIR });
await migrate();

// Without a provider key the API still serves sign-in and reads; chain routes answer 503.
const chain = await createChainIfConfigured(env);

const fee = env.KHOOM_FEE_ADDRESS
  ? {
      address: env.KHOOM_FEE_ADDRESS,
      adaUsd: env.KHOOM_FEE_ADA_USD,
      usdTokens: parseUsdTokens(env.KHOOM_FEE_TOKENS),
    }
  : null;

const app = await buildApp({ env, db, chain, fee });
await app.listen({ port: Number(env.PORT), host: "0.0.0.0" });
