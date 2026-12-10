import { Network } from "@khoom/model";
import { type Static, Type } from "typebox";
import { Value } from "typebox/value";

const Env = Type.Object({
  PORT: Type.String({ default: "4000" }),
  CORS_ORIGINS: Type.String({ default: "http://localhost:3000" }),
  DATABASE_URL: Type.String({ minLength: 1 }),
  CARDANO_NETWORK: Network,
  DEMETER_API_KEY: Type.String({ default: "" }),
});
export type Env = Static<typeof Env>;

/** Reads and validates the environment; fails fast with the list of problems. */
export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const env = Value.Default(Env, { ...source });
  if (!Value.Check(Env, env)) {
    const problems = [...Value.Errors(Env, env)].map(
      (e) => `${e.instancePath || "/"} ${e.message}`,
    );
    throw new Error(`Invalid environment:\n  ${problems.join("\n  ")}`);
  }
  return env;
}
