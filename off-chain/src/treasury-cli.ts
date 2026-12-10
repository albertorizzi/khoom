// Prints the native-script multisig treasury for a set of members.
//
//   npm run treasury -- --required 2 --member <keyhash> --member <keyhash> \
//     [--member …] [--stake-key <creator stake key hash>] [--mainnet] [--out file.json]
//
// Output: script hash, address, and the script JSON in cardano-cli format.
import { writeFileSync } from "node:fs";
import { toCardanoCliJson, treasury } from "./treasury/native-script.js";

const args = process.argv.slice(2);
const values = (flag: string) => args.flatMap((a, i) => (a === flag && args[i + 1] ? [args[i + 1]!] : []));
const members = values("--member");
const required = Number(values("--required")[0] ?? NaN);
const stakeKey = values("--stake-key")[0];
const out = values("--out")[0];
const networkId = args.includes("--mainnet") ? 1 : 0;

if (members.length === 0 || !Number.isInteger(required)) {
  console.error("usage: npm run treasury -- --required <M> --member <keyhash> [--member …] [--stake-key <hash>] [--mainnet] [--out file]");
  process.exit(1);
}
const t = treasury(
  { members, required },
  stakeKey ? { type: "creator", stakeKeyHash: stakeKey } : { type: "script" },
  networkId,
);
const json = JSON.stringify(toCardanoCliJson(t.script), null, 2);
console.log(`script hash: ${t.scriptHash}`);
console.log(`address:     ${t.address}`);
console.log(`staking:     ${stakeKey ? `creator key ${stakeKey}` : "same script (M-of-N)"}`);
console.log(json);
if (out) writeFileSync(out, json + "\n");
