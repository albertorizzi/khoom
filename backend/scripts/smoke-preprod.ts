// Preprod smoke test of treasury creation, on the real chain and a throwaway in-memory database.
// Not part of `just test`, never run by CI. Needs DEMETER_API_KEY (backend/.env, or the
// environment).
//
//   just smoke-preprod                  # build only, for a funded address of the latest blocks
//   just smoke-preprod addr_test1...    # build only, for this address (a key address)
//   just smoke-preprod submit           # the whole creation with the team's test wallet
//
// Build only: the preview and the creation through the backend's own code, for somebody else's
// wallet; the transaction is checked, never signed, never submitted.
//
// `submit`: the walk-through of PRD R3 through the API, with the test wallet of
// off-chain/.env.local (MNEMONIC, preprod test ADA only). The wallet signs in, creates an
// organization with two more signers (a Cardano key and an Ethereum key, M = 2), creates the
// treasury, signs the creation with `signTx(cbor, true)` as the dApp does, follows it to
// confirmed, then pays 5 test ADA to the treasury and reads it in the balance. Then the treasury
// pays 2 test ADA back to the wallet (PRD R4): the wallet proposes it with the Ethereum signer as
// the second approver, that signer approves the digest, the wallet prepares the final
// transaction, signs it, and it is followed to confirmed. A wallet with a
// single UTxO is first split (a payment to itself), so the creation has a collateral apart
// from its seed. Each transaction is sent once: a failure is reported, never retried.
import type {
  AccountBalance,
  AccountPreview,
  CreatedAccount,
  OrganizationSummary,
  TransactionDetail,
  TransactionPreview,
  TreasuryAccount,
  UnsignedTransaction,
  WalletContext,
} from "@khoom/model";
import { ethereumAddress, ethereumWalletSign, fromBech32, publicKeyFor } from "@khoom/off-chain";
import { demeterUrl } from "@khoom/off-chain/node";
import { MeshWallet, output, type UTxO } from "@meshsdk/core";
import { deserializeTx, toTxUnspentOutput } from "@meshsdk/core-cst";
import { eq } from "drizzle-orm";
import { createAccount, previewAccount } from "../src/accounts/create.ts";
import { buildApp } from "../src/app.ts";
import { type Chain, createChain } from "../src/chain/provider.ts";
import { createDb, type Db } from "../src/db/client.ts";
import { members, organizations, users, userWallets } from "../src/db/schema.ts";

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
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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
const cborOf = (u: UTxO) => toTxUnspentOutput(u).toCbor().toString();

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

/** What the dApp sends: the UTxOs, and the smallest ADA-only one of 5 ADA or more as collateral. */
function walletContext(address: string, utxos: UTxO[]): WalletContext {
  const collateral = utxos
    .filter((u) => pureAda(u) && lovelaceOf(u) >= 5n * ADA)
    .sort((a, b) => (lovelaceOf(a) < lovelaceOf(b) ? -1 : 1))
    .slice(0, 1);
  return {
    changeAddress: address,
    utxos: utxos.map(cborOf),
    collateral: collateral.map(cborOf),
  };
}

const preprodChain = () =>
  createChain({
    CARDANO_NETWORK: "preprod",
    DEMETER_API_KEY: key,
    INDEXER_URL: "",
    YACI_ADMIN_URL: "",
  });

/** The Ethereum key of the third signer: a fixed test key, never a real one. */
const ETH_PRIVATE = Uint8Array.from(Buffer.from("55".repeat(32), "hex"));
const ETH_SIGNER = publicKeyFor("ethereum", ETH_PRIVATE);
/** The second Cardano signer: a key hash nobody holds. */
const BOB_KEY = "b0".repeat(28);

/** Two more signers of the organization: a Cardano key and an Ethereum key. */
async function addSigners(db: Db, organizationId: string) {
  const [bob, eve] = await db
    .insert(members)
    .values([
      {
        organizationId,
        displayName: "Bob",
        isSigner: true,
        signerType: "cardano" as const,
        signerKey: BOB_KEY,
      },
      {
        organizationId,
        displayName: "Eve",
        isSigner: true,
        signerType: "ethereum" as const,
        signerKey: ETH_SIGNER,
      },
    ])
    .returning();
  if (!bob || !eve) throw new Error("could not seed the members");
  return { bob, eve };
}

/** Checks an unsigned creation and prints what it holds. True when every check passes. */
async function checkCreation(
  chain: Chain,
  input: {
    account: TreasuryAccount;
    transaction: UnsignedTransaction;
    preview: AccountPreview;
    creatorKey: string;
  },
): Promise<boolean> {
  const { account, transaction, preview, creatorKey } = input;
  const { params } = await chain.builder.chain();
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

  const checks: [string, boolean][] = [
    ["the fee is set", fee > 0n],
    [
      "the settings output is at the treasury address",
      settingsOut?.address().toBech32() === account.address,
    ],
    ["the settings output holds at least its min-ADA", settingsLovelace >= minAda],
    [
      "the settings output holds the price the preview stated",
      settingsLovelace.toString() === preview.cost.settingsOutput,
    ],
    [
      "the settings NFT is minted",
      body.mint()?.size === 1 && !!settingsOut?.amount().multiasset()?.size,
    ],
    [
      "the account's stake credential is registered",
      registered.length === 1 && registered[0] === account.scriptHash,
    ],
    [
      "only the creator signs",
      JSON.stringify(transaction.requiredCardanoSigners) === JSON.stringify([creatorKey]),
    ],
  ];
  for (const [what, ok] of checks) console.log(`${ok ? "✓" : "✗"} ${what}`);
  return checks.every(([, ok]) => ok);
}

// ------------------------------------------------------------------ build only

async function buildOnly(given: string | undefined) {
  const { address, utxos } = given
    ? { address: given, utxos: await plainUtxos(given) }
    : await findAddress();
  if (!isKeyAddress(address)) throw new Error(`${address} is not a key address`);
  if (!enough(utxos)) throw new Error(`${address} has too little to create a treasury`);
  const creatorKey = fromBech32(address).payment.hash.toLowerCase();
  console.log(`Wallet: ${address} (${utxos.length} plain UTxOs read)`);

  const chain = await preprodChain();
  const handle = createDb({ dataDir: "memory://" });
  await handle.migrate();
  const { db } = handle;
  let ok = false;
  try {
    const [user] = await db.insert(users).values({}).returning();
    const [org] = await db.insert(organizations).values({ name: "Smoke" }).returning();
    if (!user || !org) throw new Error("could not seed the database");
    const [me] = await db
      .insert(members)
      .values({
        organizationId: org.id,
        userId: user.id,
        displayName: "Creator",
        isAdmin: true,
        isSigner: true,
        signerType: "cardano",
        signerKey: creatorKey,
      })
      .returning();
    if (!me) throw new Error("could not seed the creator");
    const { bob, eve } = await addSigners(db, org.id);
    const choice = {
      signerMemberIds: [me.id, bob.id, eve.id],
      threshold: 2,
      stake: "self" as const,
    };
    const preview = await previewAccount(db, chain, { organizationId: org.id, me, body: choice });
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
    ok = await checkCreation(chain, { account, transaction, preview, creatorKey });
  } finally {
    await handle.close();
  }
  console.log("Built only: nothing was signed or submitted.");
  if (!ok) process.exit(1);
}

// ---------------------------------------------------------------------- submit

/** Polls `read` every 10 s until `done`, for at most 6 minutes. */
async function until<T>(what: string, read: () => Promise<T>, done: (v: T) => boolean) {
  const deadline = Date.now() + 6 * 60_000;
  let last: T | undefined;
  while (Date.now() < deadline) {
    last = await read();
    if (done(last)) return last;
    await sleep(10_000);
  }
  throw new Error(`timed out waiting for ${what}; last: ${JSON.stringify(last)}`);
}

async function submit() {
  const words = (process.env.MNEMONIC ?? "").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    throw new Error("submit needs the test wallet: MNEMONIC in off-chain/.env.local");
  }
  const chain = await preprodChain();
  const wallet = new MeshWallet({ networkId: 0, key: { type: "mnemonic", words } });
  await wallet.init();
  const address = await wallet.getChangeAddress();
  const creatorKey = fromBech32(address).payment.hash.toLowerCase();
  console.log(`Test wallet: ${address}`);

  /** Builds parts paid by the test wallet, signs them as the dApp would, sends them once. */
  async function pay(to: string, lovelace: bigint, label: string) {
    const utxos = await chain.utxosAt(address);
    const built = await chain.builder.build([output({ address: to, value: { lovelace } })], {
      payer: { changeAddress: address, utxos: utxos.map(cborOf) },
    });
    await built.addWitnesses(await wallet.signTx(built.tx, true));
    await built.submit();
    console.log(`${label}: ${built.txHash}`);
    await until(
      `${label} to land`,
      () => chain.confirm(built.txHash, address),
      (landed) => landed,
    );
    return built.txHash;
  }

  // 1. A collateral apart from the seed: split a single UTxO with a payment to itself.
  let utxos = await chain.utxosAt(address);
  if (utxos.length === 0) throw new Error("the test wallet holds nothing on preprod");
  if (utxos.length < 2) {
    await pay(address, 5n * ADA, "Split (a payment to itself)");
    utxos = await chain.utxosAt(address);
  } else {
    console.log(`The wallet already has ${utxos.length} UTxOs: no split.`);
  }

  // 2. The API on a throwaway database, signed in as the wallet.
  process.env.NODE_ENV = "test"; // quiet request logs
  const handle = createDb({ dataDir: "memory://" });
  await handle.migrate();
  const app = await buildApp({
    env: { CORS_ORIGINS: "http://localhost:3000", CARDANO_NETWORK: "preprod" },
    db: handle.db,
    chain,
  });
  let cookie = "";
  const send = async <T>(
    method: "GET" | "POST",
    url: string,
    payload?: object,
    as: string = cookie,
  ) => {
    const res = await app.inject({ method, url, payload, headers: as ? { cookie: as } : {} });
    if (res.statusCode !== 200) throw new Error(`${method} ${url}: ${res.statusCode} ${res.body}`);
    return { json: res.json() as T, cookies: res.cookies };
  };

  try {
    const { json: challenge } = await send<{ challengeId: string; message: string }>(
      "POST",
      "/api/auth/challenge",
      { chain: "cardano", address },
    );
    const proof = await wallet.signData(challenge.message, address);
    const verified = await send("POST", "/api/auth/verify", {
      challengeId: challenge.challengeId,
      proof: { chain: "cardano", ...proof },
    });
    const session = verified.cookies.find((c) => c.name === "khoom_session");
    if (!session) throw new Error("no session cookie");
    cookie = `khoom_session=${session.value}`;

    const { json: org } = await send<OrganizationSummary>("POST", "/api/organizations", {
      name: "Khoom smoke",
      displayName: "Creator",
      signerWallet: { chain: "cardano", key: creatorKey },
    });
    const [me] = await handle.db.select().from(members).where(eq(members.organizationId, org.id));
    if (!me) throw new Error("the creator is not a member");
    const { bob, eve } = await addSigners(handle.db, org.id);
    const choice = { signerMemberIds: [me.id, bob.id, eve.id], threshold: 2, stake: "self" };

    // 3. Preview, create, check before signing anything.
    const { json: preview } = await send<AccountPreview>(
      "POST",
      `/api/organizations/${org.id}/accounts/preview`,
      choice,
    );
    const { json: created } = await send<CreatedAccount>(
      "POST",
      `/api/organizations/${org.id}/accounts`,
      { ...choice, name: "Smoke treasury", wallet: walletContext(address, utxos) },
    );
    const { account, transaction } = created;
    if (!(await checkCreation(chain, { account, transaction, preview, creatorKey }))) {
      throw new Error("the creation failed its checks: not signed");
    }

    // 4. Sign as the dApp does, hand the witness to the pipeline, follow it.
    const witness = await wallet.signTx(transaction.unsignedCbor, true);
    const { json: signed } = await send<UnsignedTransaction>(
      "POST",
      `/api/transactions/${transaction.id}/witnesses`,
      { witness },
    );
    console.log(`Creation: ${signed.txHash} (${signed.status})`);
    const final = await until(
      "the creation to confirm",
      async () =>
        (await send<UnsignedTransaction>("GET", `/api/transactions/${transaction.id}`)).json,
      (t) => t.status === "confirmed" || t.status === "failed",
    );
    if (final.status !== "confirmed") throw new Error(`the creation is ${final.status}`);
    const { json: active } = await send<TreasuryAccount>("GET", `/api/accounts/${account.id}`);
    console.log(`✓ the creation is confirmed; the treasury is ${active.status}`);
    if (active.status !== "active") throw new Error("the treasury is not active");

    // 5. A deposit: a plain payment from the wallet, once its change from the creation is seen.
    await until(
      "the wallet's change from the creation",
      () => chain.utxosAt(address),
      (us) => us.some((u) => u.input.txHash === transaction.txHash),
    );
    await pay(account.address, 5n * ADA, "Deposit");
    const expected = BigInt(preview.cost.settingsOutput) + 5n * ADA;
    const balance = await until(
      "the deposit in the balance",
      async () => (await send<AccountBalance>("GET", `/api/accounts/${account.id}/balance`)).json,
      (b) => BigInt(b.assets.find((a) => a.unit === "lovelace")?.quantity ?? "0") === expected,
    );
    console.log(
      `✓ the balance shows ${expected} lovelace in ${balance.utxoCount} UTxOs ` +
        `(${balance.utxos.filter((u) => u.holdsSettings).length} holding the settings NFT)`,
    );

    // 6. A payment from the treasury back to the wallet, approved by the wallet and Eve.
    const amount = 2n * ADA;
    const request = { recipient: address, unit: "lovelace", quantity: amount.toString() };
    const approvers = [me.id, eve.id];
    const { json: reviewed } = await send<TransactionPreview>(
      "POST",
      `/api/accounts/${account.id}/transactions/preview`,
      { kind: "spend", request, approverMemberIds: approvers },
    );
    const { json: proposal } = await send<TransactionDetail>(
      "POST",
      `/api/accounts/${account.id}/transactions`,
      { kind: "spend", request, approverMemberIds: approvers, previewHash: reviewed.previewHash },
    );
    console.log(`Proposal ${proposal.id}: ${proposal.status}, digest ${proposal.digest}`);

    // Eve signs in with her Ethereum key, is linked to her member row, and approves.
    const { json: eveChallenge } = await send<{ challengeId: string; message: string }>(
      "POST",
      "/api/auth/challenge",
      { chain: "ethereum", address: ethereumAddress(ETH_SIGNER) },
      "",
    );
    const eveVerified = await send(
      "POST",
      "/api/auth/verify",
      {
        challengeId: eveChallenge.challengeId,
        proof: {
          chain: "ethereum",
          signature: ethereumWalletSign(ETH_PRIVATE, eveChallenge.message),
        },
      },
      "",
    );
    const eveSession = eveVerified.cookies.find((c) => c.name === "khoom_session");
    if (!eveSession) throw new Error("no session cookie for Eve");
    const [eveWallet] = await handle.db
      .select()
      .from(userWallets)
      .where(eq(userWallets.key, ETH_SIGNER));
    if (!eveWallet) throw new Error("Eve's wallet was not recorded");
    await handle.db.update(members).set({ userId: eveWallet.userId }).where(eq(members.id, eve.id));
    const { json: approved } = await send<TransactionDetail>(
      "POST",
      `/api/transactions/${proposal.id}/approvals`,
      { signature: ethereumWalletSign(ETH_PRIVATE, proposal.approvalMessage ?? "") },
      `khoom_session=${eveSession.value}`,
    );
    console.log(`✓ Eve approved: ${approved.phase}`);
    if (approved.phase !== "ready_to_build") throw new Error("the proposal is not ready to build");

    // The wallet prepares the final transaction with its UTxOs as they are now, and signs it.
    await until(
      "the wallet's change from the deposit",
      () => chain.utxosAt(address),
      (us) => us.length > 0,
    );
    const { json: prepared } = await send<TransactionDetail>(
      "POST",
      `/api/transactions/${proposal.id}/build`,
      { wallet: walletContext(address, await chain.utxosAt(address)) },
    );
    if (!prepared.built) throw new Error("no built transaction");
    console.log(
      `Payment ${prepared.built.txHash}: fee ${prepared.built.fee} lovelace, valid until ${prepared.built.validUntil}`,
    );
    const paymentWitness = await wallet.signTx(prepared.built.cbor, true);
    const { json: sent } = await send<TransactionDetail>(
      "POST",
      `/api/transactions/${proposal.id}/witnesses`,
      { witness: paymentWitness },
    );
    console.log(`Payment sent: ${sent.status}`);
    const paid = await until(
      "the payment to confirm",
      async () => (await send<TransactionDetail>("GET", `/api/transactions/${proposal.id}`)).json,
      (t) => t.status === "confirmed" || t.status === "failed" || t.status === "expired",
    );
    if (paid.status !== "confirmed") {
      throw new Error(`the payment is ${paid.status}: ${JSON.stringify(paid.error)}`);
    }
    console.log(`✓ the payment is confirmed: ${paid.txHash}`);
    const after = await until(
      "the payment in the balance",
      async () => (await send<AccountBalance>("GET", `/api/accounts/${account.id}/balance`)).json,
      (b) =>
        BigInt(b.assets.find((a) => a.unit === "lovelace")?.quantity ?? "0") === expected - amount,
    );
    if (after.reservedAssets.length > 0)
      throw new Error("funds are still reserved after the payment");
    console.log(`✓ the treasury holds ${expected - amount} lovelace, nothing reserved`);
    console.log(`Treasury: ${account.address}`);
  } finally {
    await app.close();
    await handle.close();
  }
}

const arg = process.argv[2]?.trim() || undefined;
(arg === "submit" ? submit() : buildOnly(arg)).catch((error) => {
  console.error(
    `✗ ${redact(error instanceof Error ? (error.stack ?? error.message) : String(error))}`,
  );
  console.error(redact(JSON.stringify(error)));
  process.exit(1);
});
