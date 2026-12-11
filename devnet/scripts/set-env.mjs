// Publishes (or clears) the Yaci devnet connection details in the project's
// shared ../.env, so off-chain/devnet consumers find them at the standard
// keys defined by the cardano-init interface contract.
//
//   node scripts/set-env.mjs            # write the devnet connection details
//   node scripts/set-env.mjs --indexer-port 38080 --admin-port 38000
//                                       # the same, for a devnet on other ports (`just shared`)
//   node scripts/set-env.mjs --clear    # blank them out again (used by `clean`)
//
// The write is idempotent: existing keys are replaced in place (no duplicate
// lines accumulate across repeated `just dev` runs); every other line in the
// .env — CARDANO_NETWORK, comments, blanks — is preserved untouched.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// This script lives at test/scripts/; the project root is two levels up.
const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const envPath = resolve(projectRoot, ".env");

const clear = process.argv.includes("--clear");
const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const indexerPort = arg("--indexer-port", "8080");
const adminPort = arg("--admin-port", "10000");

// Standard local Yaci DevKit endpoints (see ./README.md and the devkit docs).
// INDEXER_URL / INDEXER_PORT are the contract's connection keys; YACI_ADMIN_URL
// is an extra key Yaci adds for its faucet/topup admin API.
const SET = {
  INDEXER_URL: `http://localhost:${indexerPort}/api/v1/`,
  INDEXER_PORT: indexerPort,
  YACI_ADMIN_URL: `http://localhost:${adminPort}`,
};

// On clear: blank the contract keys; drop the Yaci-specific admin key entirely.
const updates = clear
  ? { INDEXER_URL: "", INDEXER_PORT: "" }
  : SET;
const removeKeys = clear ? new Set(["YACI_ADMIN_URL"]) : new Set();

const original = existsSync(envPath) ? readFileSync(envPath, "utf-8") : "";
const lines = original.length > 0 ? original.split("\n") : [];

const pending = new Set(Object.keys(updates));
const out = [];
for (const line of lines) {
  const match = /^([A-Za-z_][A-Za-z0-9_]*)=/.exec(line);
  const key = match?.[1];
  if (key && removeKeys.has(key)) continue; // drop this line
  if (key && pending.has(key)) {
    out.push(`${key}=${updates[key]}`);
    pending.delete(key);
  } else {
    out.push(line);
  }
}
// Append any keys that weren't already present.
for (const key of pending) out.push(`${key}=${updates[key]}`);

// Normalize to a single trailing newline (LF).
let text = out.join("\n").replace(/\n+$/, "");
if (text.length > 0) text += "\n";
writeFileSync(envPath, text);

if (clear) {
  console.log(`Cleared Yaci connection details from ${envPath}`);
} else {
  console.log(`Wrote Yaci connection details to ${envPath}:`);
  for (const [k, v] of Object.entries(SET)) console.log(`  ${k}=${v}`);
}
