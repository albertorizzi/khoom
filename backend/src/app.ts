import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import Fastify from "fastify";
import type { Chain } from "./chain/provider.ts";
import type { Db } from "./db/client.ts";
import type { Env } from "./env.ts";
import { registerErrorHandler } from "./errors.ts";
import type { FeeConfig } from "./payroll/fee.ts";
import { registerChain } from "./plugins/chain.ts";
import { registerSession } from "./plugins/session.ts";
import { accountRoutes } from "./routes/accounts.ts";
import { assetRoutes } from "./routes/assets.ts";
import { authRoutes } from "./routes/auth.ts";
import { healthRoutes } from "./routes/health.ts";
import { invitationRoutes } from "./routes/invitations.ts";
import { organizationRoutes } from "./routes/organizations.ts";
import { payrollRoutes } from "./routes/payrolls.ts";
import { swapRoutes } from "./routes/swaps.ts";
import { transactionRoutes } from "./routes/transactions.ts";
import { startReconciler } from "./transactions/reconcile.ts";

export type AppOptions = {
  env: Pick<Env, "CORS_ORIGINS" | "CARDANO_NETWORK">;
  db: Db;
  /**
   * The chain routes build and submit with. Null (or left out) when no provider is configured:
   * the app boots anyway and the routes that need the chain answer 503 CHAIN_NOT_CONFIGURED.
   * Tests pass a fake one.
   */
  chain?: Chain | null;
  /**
   * How often pending transactions are brought up to date with the chain in the background, in
   * ms; 0 turns it off (tests run passes themselves). Default 15 s when there is a chain.
   */
  reconcileIntervalMs?: number;
  /** The Khoom fee of payroll runs; null (or left out) for runs without a fee output. */
  fee?: FeeConfig | null;
};

/**
 * Where the dApp is served from: it names the domain in the sign-in message and decides
 * whether the session cookie is `secure`. Taken from the first allowed origin, so there is
 * no second place to configure it.
 */
function site(corsOrigins: string[]) {
  try {
    const url = new URL(corsOrigins[0] ?? "http://localhost:3000");
    return { domain: url.host, secureCookie: url.protocol === "https:" };
  } catch {
    return { domain: "localhost:3000", secureCookie: false };
  }
}

/** Builds the app without listening, so tests can use `app.inject`. */
export async function buildApp({
  env,
  db,
  chain = null,
  reconcileIntervalMs = 15_000,
  fee = null,
}: AppOptions) {
  const app = Fastify({
    logger: process.env.NODE_ENV !== "test",
  }).withTypeProvider<TypeBoxTypeProvider>();
  registerErrorHandler(app);

  const origins = env.CORS_ORIGINS.split(",").map((o) => o.trim());
  const { domain, secureCookie } = site(origins);

  // With credentials a wildcard origin is refused by browsers, so the list is explicit.
  await app.register(cors, {
    origin: origins,
    credentials: true,
    methods: ["GET", "HEAD", "POST", "PATCH", "DELETE"],
  });
  await app.register(cookie);

  app.decorate("db", db);
  registerChain(app, chain);
  registerSession(app, { secure: secureCookie });

  await app.register(healthRoutes, { network: env.CARDANO_NETWORK });
  await app.register(authRoutes, { network: env.CARDANO_NETWORK, domain, secureCookie });
  await app.register(organizationRoutes, { network: env.CARDANO_NETWORK, domain });
  await app.register(invitationRoutes, { domain });
  await app.register(accountRoutes, { network: env.CARDANO_NETWORK });
  await app.register(transactionRoutes, { fee });
  await app.register(payrollRoutes);
  await app.register(assetRoutes, { fee });
  await app.register(swapRoutes, { fee });
  if (chain && reconcileIntervalMs > 0) {
    let stop: (() => void) | undefined;
    app.addHook("onReady", async () => {
      stop = startReconciler(db, chain, app.log, reconcileIntervalMs);
    });
    app.addHook("onClose", async () => stop?.());
  }
  return app;
}
