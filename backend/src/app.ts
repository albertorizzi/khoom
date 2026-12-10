import cors from "@fastify/cors";
import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import Fastify from "fastify";
import type { Env } from "./env.ts";
import { registerErrorHandler } from "./errors.ts";
import { healthRoutes } from "./routes/health.ts";

/** Builds the app without listening, so tests can use `app.inject`. */
export async function buildApp(env: Pick<Env, "CORS_ORIGINS" | "CARDANO_NETWORK">) {
  const app = Fastify({
    logger: process.env.NODE_ENV !== "test",
  }).withTypeProvider<TypeBoxTypeProvider>();
  registerErrorHandler(app);
  await app.register(cors, { origin: env.CORS_ORIGINS.split(",").map((o) => o.trim()) });
  await app.register(healthRoutes, { network: env.CARDANO_NETWORK });
  return app;
}
