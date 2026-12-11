// Registers the stake credentials of the example spend rules (`unlock_after`, `spend_limit`) on
// preprod. Every spend from a treasury with a rule withdraws zero from that rule's credential,
// and the ledger refuses a withdrawal from an unregistered one, so each rule is registered once
// per network, for every treasury. Not part of `just test`, never run by CI. Needs
// DEMETER_API_KEY (backend/.env, or the environment).
//
//   just register-rules-preprod          # says which rules are registered; changes nothing
//   just register-rules-preprod submit   # registers the missing ones with the test wallet
//
// `submit` pays with the test wallet of off-chain/.env.local (MNEMONIC, preprod test ADA only):
// the fee and the stake deposit (`keyDeposit`, 2 test ADA) of each missing rule. The deposit
// stays locked for good: a rule's `publish` accepts its registration and nothing else, so no one
// can unregister it. Each transaction is sent once: a failure is reported, never retried.
import { type RuleName, registerScriptStake, ruleScript } from "@khoom/off-chain";
import { collateral, MeshWallet, type UTxO } from "@meshsdk/core";
import { toTxUnspentOutput } from "@meshsdk/core-cst";
import { createChain } from "../src/chain/provider.ts";

const RULES: RuleName[] = ["unlock_after", "spend_limit"];
const ADA = 1_000_000n;
const key = (process.env.DEMETER_API_KEY ?? "").trim();
if (!key) {
  console.error("Missing DEMETER_API_KEY: set it in backend/.env (a Demeter preprod key),");
  console.error("or run: DEMETER_API_KEY=<key> just register-rules-preprod");
  process.exit(1);
}
/** The key is in the provider's hostname: never print it. */
const redact = (text: string) => text.split(key).join("<DEMETER_API_KEY>");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const lovelaceOf = (u: UTxO) =>
  BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0");
const cborOf = (u: UTxO) => toTxUnspentOutput(u).toCbor().toString();

async function main(submit: boolean) {
  const chain = await createChain({
    CARDANO_NETWORK: "preprod",
    DEMETER_API_KEY: key,
    INDEXER_URL: "",
    YACI_ADMIN_URL: "",
  });
  const rules = RULES.map((name) => ({ name, script: ruleScript(name, chain.networkId) }));
  const states = await Promise.all(rules.map((r) => chain.stakeRegistered(r.script.rewardAddress)));
  for (const [i, r] of rules.entries()) {
    const state =
      states[i] === true ? "registered" : states[i] === false ? "NOT registered" : "unknown";
    console.log(`${r.name}: ${r.script.rewardAddress} (script ${r.script.hash}): ${state}`);
  }
  const missing = rules.filter((_, i) => states[i] !== true);
  if (missing.length === 0) {
    console.log("✓ every rule is registered on preprod");
    return;
  }
  if (!submit) {
    console.log("Nothing changed. Run `just register-rules-preprod submit` to register them.");
    process.exit(1);
  }

  const words = (process.env.MNEMONIC ?? "").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0)
    throw new Error("submit needs the test wallet: MNEMONIC in off-chain/.env.local");
  const wallet = new MeshWallet({ networkId: 0, key: { type: "mnemonic", words } });
  await wallet.init();
  const address = await wallet.getChangeAddress();
  const utxos = await chain.utxosAt(address);
  // A script certificate needs collateral: the smallest ADA-only UTxO of 5 ADA or more.
  const coll = utxos
    .filter((u) => u.output.amount.length === 1 && lovelaceOf(u) >= 5n * ADA)
    .sort((a, b) => (lovelaceOf(a) < lovelaceOf(b) ? -1 : 1))[0];
  if (!coll)
    throw new Error(`the test wallet ${address} has no ADA-only UTxO of 5 ADA for collateral`);
  console.log(`Test wallet: ${address} (${utxos.length} UTxOs)`);

  // One transaction for every missing rule: the wallet pays the fee and the deposits.
  const parts = missing.flatMap((r) => registerScriptStake({ script: r.script, redeemer: 0n }));
  const built = await chain.builder.build([...parts, collateral({ utxo: cborOf(coll) })], {
    payer: { changeAddress: address, utxos: utxos.map(cborOf) },
  });
  await built.addWitnesses(await wallet.signTx(built.tx, true));
  await built.submit();
  console.log(`Registration of ${missing.map((r) => r.name).join(", ")}: ${built.txHash}`);

  const deadline = Date.now() + 6 * 60_000;
  while (Date.now() < deadline) {
    const now = await Promise.all(
      missing.map((r) => chain.stakeRegistered(r.script.rewardAddress)),
    );
    if (now.every((s) => s === true)) {
      console.log("✓ every rule is registered on preprod");
      return;
    }
    await sleep(10_000);
  }
  throw new Error(`timed out waiting for ${built.txHash} to register the rules`);
}

main(process.argv[2]?.trim() === "submit").catch((error) => {
  console.error(
    `✗ ${redact(error instanceof Error ? (error.stack ?? error.message) : String(error))}`,
  );
  console.error(redact(JSON.stringify(error)));
  process.exit(1);
});
