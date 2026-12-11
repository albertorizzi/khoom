import { Network } from "@khoom/model";
import { type Static, Type } from "typebox";
import { Value } from "typebox/value";

const Env = Type.Object({
  PORT: Type.String({ default: "4000" }),
  CORS_ORIGINS: Type.String({ default: "http://localhost:3000" }),
  /** Empty means the embedded PGlite in DATA_DIR: no Docker, no server to run. */
  DATABASE_URL: Type.String({ default: "" }),
  /** Where PGlite keeps its data when DATABASE_URL is empty. */
  DATA_DIR: Type.String({ default: "./.data" }),
  CARDANO_NETWORK: Network,
  DEMETER_API_KEY: Type.String({ default: "" }),
  /** A local devnet's indexer (Yaci). Set, it wins over Demeter; blank means Demeter. */
  INDEXER_URL: Type.String({ default: "" }),
  /** The devnet's admin API (faucet); only read together with INDEXER_URL. */
  YACI_ADMIN_URL: Type.String({ default: "" }),
  /** Where the Khoom fee of payroll runs goes (bech32). Blank: runs carry no fee output. */
  KHOOM_FEE_ADDRESS: Type.String({ default: "" }),
  /** USD per ADA for the fee of ADA runs: a fixed hackathon price, not an oracle. */
  KHOOM_FEE_ADA_USD: Type.String({ default: "0.45" }),
  /** Tokens priced at 1 USD per whole unit, `unit:decimals` comma-separated. */
  KHOOM_FEE_TOKENS: Type.String({ default: "" }),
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
