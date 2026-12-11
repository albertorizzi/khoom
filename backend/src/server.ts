import { buildApp } from "./app.ts";
import { createChainIfConfigured } from "./chain/provider.ts";
import { createDb } from "./db/client.ts";
import { loadEnv } from "./env.ts";

const env = loadEnv();
// Migrations are applied at start-up, so `just frontend` needs no second command.
const { db, migrate } = createDb({ url: env.DATABASE_URL || undefined, dataDir: env.DATA_DIR });
await migrate();

// Without a provider key the API still serves sign-in and reads; chain routes answer 503.
const chain = await createChainIfConfigured(env);

const app = await buildApp({ env, db, chain });
await app.listen({ port: Number(env.PORT), host: "0.0.0.0" });
