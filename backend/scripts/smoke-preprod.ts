// Preprod smoke test of treasury creation: builds the creation transaction on the real chain,
// through the backend's own code (the preview, then the creation, on a throwaway in-memory
// database), for the wallet of a funded preprod address. It never signs and never submits: the
// address is somebody else's, and nothing leaves this process but reads.
//
//   just smoke-preprod                  # picks a funded address from the latest blocks
//   just smoke-preprod addr_test1...    # or uses this one (its payment part must be a key)
//
// Needs DEMETER_API_KEY (backend/.env, or the environment). Not part of `just test`.
import type { WalletContext } from "@khoom/model";
import { fromBech32, publicKeyFor } from "@khoom/off-chain";
import { demeterUrl } from "@khoom/off-chain/node";
import type { UTxO } from "@meshsdk/core";
import { deserializeTx, toTxUnspentOutput } from "@meshsdk/core-cst";
import { createAccount, previewAccount } from "../src/accounts/create.ts";
import { createChain } from "../src/chain/provider.ts";
import { createDb } from "../src/db/client.ts";
import { members, organizations, users } from "../src/db/schema.ts";

const ADA = 1_000_000n;
const key = (process.env.DEMETER_API_KEY ?? "").trim();
if (!key) {
  console.error(
    "Missing DEMETER_API_KEY: set it in backend/.env (a Demeter preprod key, https://demeter.run),",
  );
  console.error("or run: DEMETER_API_KEY=<key> just smoke-preprod");
  process.exit(1);
}
const api = demeterUrl("preprod", key);
/** The key is in the provider's hostname: never print it. */
const redact = (text: string) => text.split(key).join("<DEMETER_API_KEY>");

type BfAmount = { unit: string; quantity: string };
type BfUtxo = {
  tx_hash: string;
  output_index: number;
  amount: BfAmount[];
  data_hash: string | null;
  inline_datum: string | null;
  reference_script_hash: string | null;
};

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${api}${path}`);
  if (!res.ok) throw new Error(`GET ${path}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

/** A key-payment address's plain UTxOs (no datum, no script), at most one page of them. */
async function plainUtxos(address: string): Promise<UTxO[]> {
  let page: BfUtxo[];
  try {
    page = await get<BfUtxo[]>(`/addresses/${address}/utxos?count=50`);
  } catch {
    return [];
  }
  return page
    .filter((u) => !u.data_hash && !u.inline_datum && !u.reference_script_hash)
    .map((u) => ({
      input: { txHash: u.tx_hash, outputIndex: u.output_index },
      output: { address, amount: u.amount },
    }));
}

const lovelaceOf = (u: UTxO) =>
  BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0");
const pureAda = (u: UTxO) => u.output.amount.length === 1;

/** Whether the UTxOs can pay for a creation: a seed, a collateral, about 15 ADA in all. */
function enough(utxos: UTxO[]): boolean {
  const collateral = utxos.find((u) => pureAda(u) && lovelaceOf(u) >= 5n * ADA);
  const total = utxos.reduce((n, u) => n + lovelaceOf(u), 0n);
  return !!collateral && utxos.length >= 2 && total >= 15n * ADA;
}

const isKeyAddress = (address: string) => {
  try {
    return fromBech32(address).payment.type === "key";
  } catch {
    return false;
  }
};

/** A funded key address paid in the latest blocks: somebody's wallet, read but never used. */
async function findAddress(): Promise<{ address: string; utxos: UTxO[] }> {
  let block = await get<{ hash: string; previous_block: string | null }>("/blocks/latest");
  for (let depth = 0; depth < 20 && block; depth++) {
    const txs = await get<string[]>(`/blocks/${block.hash}/txs`);
    for (const tx of txs.slice(0, 10)) {
      const { outputs } = await get<{ outputs: { address: string }[] }>(`/txs/${tx}/utxos`);
      for (const address of new Set(outputs.map((o) => o.address))) {
        if (!address.startsWith("addr_test1") || !isKeyAddress(address)) continue;
        const utxos = await plainUtxos(address);
        if (enough(utxos)) return { address, utxos };
      }
    }
    if (!block.previous_block) break;
    block = await get(`/blocks/${block.previous_block}`);
  }
  throw new Error("no funded key address found in the latest blocks: pass one as an argument");
}

function walletContext(address: string, utxos: UTxO[]): WalletContext {
  const cbor = (u: UTxO) => toTxUnspentOutput(u).toCbor().toString();
  const collateral = utxos
    .filter((u) => pureAda(u) && lovelaceOf(u) >= 5n * ADA)
    .sort((a, b) => (lovelaceOf(a) < lovelaceOf(b) ? -1 : 1))
    .slice(0, 1);
  return { changeAddress: address, utxos: utxos.map(cbor), collateral: collateral.map(cbor) };
}

const checks: [string, boolean][] = [];
const check = (what: string, ok: boolean) => checks.push([what, ok]);

async function main() {
  const given = process.argv[2]?.trim();
  const { address, utxos } = given
    ? { address: given, utxos: await plainUtxos(given) }
    : await findAddress();
  if (!isKeyAddress(address)) throw new Error(`${address} is not a key address`);
  if (!enough(utxos)) throw new Error(`${address} has too little to create a treasury`);
  const creatorKey = fromBech32(address).payment.hash.toLowerCase();
  console.log(`Wallet: ${address} (${utxos.length} plain UTxOs read)`);

  const chain = await createChain({
    CARDANO_NETWORK: "preprod",
    DEMETER_API_KEY: key,
    INDEXER_URL: "",
    YACI_ADMIN_URL: "",
  });
  const { params } = await chain.builder.chain();

  // An organization of three signers: the wallet's key, another Cardano key, an Ethereum key.
  const handle = createDb({ dataDir: "memory://" });
  await handle.migrate();
  const { db } = handle;
  try {
    const [user] = await db.insert(users).values({}).returning();
    const [org] = await db.insert(organizations).values({ name: "Smoke" }).returning();
    if (!user || !org) throw new Error("could not seed the database");
    const [me, bob, eve] = await db
      .insert(members)
      .values([
        {
          organizationId: org.id,
          userId: user.id,
          displayName: "Creator",
          isAdmin: true,
          isSigner: true,
          signerType: "cardano" as const,
          signerKey: creatorKey,
        },
        {
          organizationId: org.id,
          displayName: "Bob",
          isSigner: true,
          signerType: "cardano" as const,
          signerKey: "b0".repeat(28),
        },
        {
          organizationId: org.id,
          displayName: "Eve",
          isSigner: true,
          signerType: "ethereum" as const,
          signerKey: publicKeyFor("ethereum", Uint8Array.from(Buffer.from("55".repeat(32), "hex"))),
        },
      ])
      .returning();
    if (!me || !bob || !eve) throw new Error("could not seed the members");
    const choice = {
      signerMemberIds: [me.id, bob.id, eve.id],
      threshold: 2,
      stake: "self" as const,
    };

    const preview = await previewAccount(db, chain, {
      organizationId: org.id,
      me,
      body: choice,
    });
    console.log(
      `Preview: ${preview.signers.length} signers, ${preview.threshold} to approve; cost ${JSON.stringify(preview.cost)}`,
    );

    const { account, transaction } = await createAccount(db, chain, {
      organizationId: org.id,
      me,
      userId: user.id,
      network: "preprod",
      body: { ...choice, name: "Smoke", wallet: walletContext(address, utxos) },
    });
    const body = deserializeTx(transaction.unsignedCbor).body();
    const fee = body.fee();
    const settingsOut = body.outputs()[0];
    const settingsLovelace = settingsOut?.amount().coin() ?? 0n;
    // Babbage min-ADA: (160 + the output's serialised size) × coinsPerUtxoSize.
    const minAda = settingsOut
      ? BigInt(160 + settingsOut.toCbor().length / 2) * BigInt(params.coinsPerUtxoSize)
      : 0n;
    const registered = (body.certs()?.values() ?? []).map(
      (c) => c.asRegistrationCert()?.stakeCredential().hash,
    );

    console.log(`Treasury address: ${account.address}`);
    console.log(
      `Unsigned transaction ${transaction.txHash}, ${transaction.unsignedCbor.length / 2} bytes`,
    );
    console.log(`  fee ${fee} lovelace`);
    console.log(`  settings output ${settingsLovelace} lovelace (min-ADA ${minAda})`);
    console.log(`  stake registrations: ${JSON.stringify(registered)}`);
    console.log(`  required signers: ${JSON.stringify(transaction.requiredCardanoSigners)}`);

    check("the fee is set", fee > 0n);
    check(
      "the settings output is at the treasury address",
      settingsOut?.address().toBech32() === account.address,
    );
    check("the settings output holds at least its min-ADA", settingsLovelace >= minAda);
    check(
      "the settings output holds the price the preview stated",
      settingsLovelace.toString() === preview.cost.settingsOutput,
    );
    check(
      "the settings NFT is minted",
      body.mint()?.size === 1 && !!settingsOut?.amount().multiasset()?.size,
    );
    check(
      "the account's stake credential is registered",
      registered.length === 1 && registered[0] === account.scriptHash,
    );
    check(
      "only the creator signs",
      JSON.stringify(transaction.requiredCardanoSigners) === JSON.stringify([creatorKey]),
    );
  } finally {
    await handle.close();
  }

  for (const [what, ok] of checks) console.log(`${ok ? "✓" : "✗"} ${what}`);
  console.log("Built only: nothing was signed or submitted.");
  if (checks.some(([, ok]) => !ok)) process.exit(1);
}

main().catch((error) => {
  console.error(
    `✗ ${redact(error instanceof Error ? (error.stack ?? error.message) : String(error))}`,
  );
  console.error(redact(JSON.stringify(error)));
  process.exit(1);
});
