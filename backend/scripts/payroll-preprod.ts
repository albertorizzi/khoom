// A payroll and a reward drop on preprod through the API (PAYROLL-PLAN P7, REWARDS-PLAN R7,
// PROGRESS M5.10 and M7.6): the treasury funds a run, an employee claims, the company takes back
// what is left; then a drop of two monthly unlocks, a recipient claims the first from their
// wallet, the company takes both back; and the treasury pays its funds back to the test wallet.
// Every transaction gets a Cardanoscan link and its size and fee, for PROGRESS. Not part of
// `just test`, never run by CI.
//
//   just payroll-preprod               # reads the wallets, balances and a swap quote; sends nothing
//   just payroll-preprod submit        # the walk-through in ADA, about 14 transactions
//   just payroll-preprod submit-token  # the walk-through in tUSDM, about 9 transactions
//
// The tUSDM walk-through (PRD G5 and G6, PROGRESS M5.10 and M8.4): the treasury swaps ADA for
// tUSDM on Minswap V2, waits for the batcher to fill the order, funds a month for Ann and Ben in
// tUSDM with the Khoom fee in tUSDM, Ann claims, the company takes Ben's salary back, and the
// treasury pays its ADA and tUSDM back to Alice.
//
// Wallets: all derived from MNEMONIC in off-chain/.env.local (preprod test ADA only). Account 0
// is Alice, who signs in, creates the organization and the treasury, and pays every fee; accounts
// 1 and 2 are the employees Ann and Ben, paid to their own wallets. The second signer of the
// treasury is "Eve", an Ethereum test key committed here, so every proposal is approved by two
// keys on two chains. The Khoom fee goes back to Alice.
//
// The database is a PGlite of its own in backend/.data/payroll-preprod-<time>, never the
// DATABASE_URL of backend/.env: the shared staging database is not touched. Each transaction is
// sent once; a failure stops the walk-through and is reported, never retried. If it stops after
// the treasury holds funds, that database still knows the treasury: start the backend on it
// (`DATABASE_URL= DATA_DIR=.data/payroll-preprod-<time> just backend`) to move them by hand.
import { mkdirSync, writeFileSync } from "node:fs";
import type {
  AccountBalance,
  CreatedAccount,
  OrganizationSummary,
  PayrollFundingSummary,
  ReclaimSummary,
  RewardFundingSummary,
  SwapSummary,
  TransactionDetail,
  TransactionPreview,
  UnsignedTransaction,
  WalletContext,
} from "@khoom/model";
import { ethereumAddress, ethereumWalletSign, fromBech32, publicKeyFor } from "@khoom/off-chain";
import { MeshWallet, output, type UTxO } from "@meshsdk/core";
import { deserializeTx, toTxUnspentOutput } from "@meshsdk/core-cst";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/app.ts";
import { type Chain, createChain } from "../src/chain/provider.ts";
import { createDb } from "../src/db/client.ts";
import { members, transactions, userWallets } from "../src/db/schema.ts";
import { liveSwapQuote } from "../src/transactions/swaps.ts";

const ADA = 1_000_000n;
/** Each employee's salary, per month. */
const SALARY = 5n * ADA;
const MONTHS = 2;
/** What Alice puts in the treasury: the run (two months of two salaries, the deposits, the fee)
 * and the drop (two unlocks of 10 ADA, the deposits, the flat USD 20 fee: 44.5 ADA at 0.45). */
const DEPOSIT = 110n * ADA;
/** The drop: Ben 6 ADA and Alice 4 ADA, over two monthly unlocks from today. */
const DROP_BEN = 6n * ADA;
const DROP_ALICE = 4n * ADA;
/** What each employee's wallet keeps for a claim: the fee and a 5 ADA collateral. */
const EMPLOYEE_FLOAT = 10n * ADA;
/** Alice's balance needed for a whole run, before the treasury pays most of it back. */
const NEEDED = 150n * ADA;

/** tUSDM, the demo's salary token (PRD Q5): Mehen's preprod test token, 6 decimals. */
const TUSDM = "11c93226aabf1e9157620857d9ac013ba111680bd837f62a7ca902140014df10745553444d";
const TUSDM_DECIMALS = 6;
const tusdm = (units: bigint) => `${(Number(units) / 10 ** TUSDM_DECIMALS).toFixed(2)} tUSDM`;
/** Each employee's salary in the tUSDM run: one month. */
const TOKEN_SALARY = 2_000_000n;
/** The ADA the treasury swaps for tUSDM; at least TOKEN_NEEDED must come out of it. */
const SWAP_IN = 20n * ADA;
const SWAP_SLIPPAGE_BPS = 300;
/** Two salaries and the fee in tUSDM (USD 2 + 2 × 0.20), with room to spare. */
const TOKEN_NEEDED = 2n * TOKEN_SALARY + 3_000_000n;
/** The tUSDM deposit: the swap, its batcher fee and deposit, the min-ADA of the run's outputs. */
const TOKEN_DEPOSIT = 40n * ADA;
const FAUCET = "https://docs.cardano.org/cardano-testnets/tools/faucet";
const scan = (txHash: string) => `https://preprod.cardanoscan.io/transaction/${txHash}`;

const key = (process.env.DEMETER_API_KEY ?? "").trim();
if (!key) {
  console.error("Missing DEMETER_API_KEY: set it in backend/.env (a Demeter preprod key).");
  process.exit(1);
}
const words = (process.env.MNEMONIC ?? "").trim().split(/\s+/).filter(Boolean);
if (words.length === 0) {
  console.error("Missing MNEMONIC: the test wallet's words in off-chain/.env.local.");
  process.exit(1);
}
/** The key is in the provider's hostname: never print it. */
const redact = (text: string) => text.split(key).join("<DEMETER_API_KEY>");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ada = (lovelace: bigint) => `${(Number(lovelace) / 1e6).toFixed(6)} ADA`;

/** The Ethereum key of the second signer: the smoke test's, a fixed test key, never a real one. */
const ETH_PRIVATE = Uint8Array.from(Buffer.from("55".repeat(32), "hex"));
const ETH_SIGNER = publicKeyFor("ethereum", ETH_PRIVATE);

type Wallet = { name: string; mesh: MeshWallet; address: string; keyHash: string };

async function walletAt(name: string, accountIndex: number): Promise<Wallet> {
  const mesh = new MeshWallet({ networkId: 0, key: { type: "mnemonic", words }, accountIndex });
  await mesh.init();
  const address = await mesh.getChangeAddress();
  return { name, mesh, address, keyHash: fromBech32(address).payment.hash.toLowerCase() };
}

const lovelaceOf = (u: UTxO) =>
  BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0");
const pureAda = (u: UTxO) => u.output.amount.length === 1;
const cborOf = (u: UTxO) => toTxUnspentOutput(u).toCbor().toString();
const total = (us: UTxO[]) => us.reduce((n, u) => n + lovelaceOf(u), 0n);

/** What the dApp sends: the UTxOs, and the smallest ADA-only one of 5 ADA or more as collateral. */
function walletContext(address: string, utxos: UTxO[]): WalletContext {
  const collateral = utxos
    .filter((u) => pureAda(u) && lovelaceOf(u) >= 5n * ADA)
    .sort((a, b) => (lovelaceOf(a) < lovelaceOf(b) ? -1 : 1))
    .slice(0, 1);
  return { changeAddress: address, utxos: utxos.map(cborOf), collateral: collateral.map(cborOf) };
}

/** Polls `read` every 10 s until `done`, for at most `minutes` (8 by default). */
async function until<T>(
  what: string,
  read: () => Promise<T>,
  done: (v: T) => boolean,
  minutes = 8,
) {
  const deadline = Date.now() + minutes * 60_000;
  let last: T | undefined;
  while (Date.now() < deadline) {
    last = await read();
    if (done(last)) return last;
    await sleep(10_000);
  }
  throw new Error(`timed out waiting for ${what}; last: ${JSON.stringify(last)}`);
}

const preprodChain = () =>
  createChain({
    CARDANO_NETWORK: "preprod",
    DEMETER_API_KEY: key,
    INDEXER_URL: "",
    YACI_ADMIN_URL: "",
  });

// ------------------------------------------------------------------------ plan

async function plan() {
  const chain = await preprodChain();
  const people = [await walletAt("Alice", 0), await walletAt("Ann", 1), await walletAt("Ben", 2)];
  console.log("Wallets (derived from MNEMONIC), preprod:");
  for (const w of people) {
    const utxos = await chain.utxosAt(w.address);
    console.log(
      `  ${w.name.padEnd(5)} ${w.address}  ${ada(total(utxos))} in ${utxos.length} UTxOs`,
    );
  }
  const alice = total(await chain.utxosAt(people[0]!.address));
  console.log(
    `\n\`submit\` sends about 14 transactions: treasury creation, a deposit of ${ada(DEPOSIT)}, ` +
      `${MONTHS} months for Ann and Ben at ${ada(SALARY)}, Ann's claim of month 1, two reclaims, ` +
      "a reward drop to Ben and Alice in two monthly unlocks, Ben's claim of the first, two " +
      "reclaims, and the treasury's funds back to Alice. Ann and Ben are topped up to " +
      `${ada(EMPLOYEE_FLOAT)} each.`,
  );
  console.log(
    alice >= NEEDED
      ? `Alice has enough (${ada(alice)}, ${ada(NEEDED)} needed).`
      : `Alice needs ${ada(NEEDED)} and has ${ada(alice)}: ask the faucet for test ADA (${FAUCET}).`,
  );
  const quote = await liveSwapQuote(chain, {
    unitIn: "lovelace",
    unitOut: TUSDM,
    amountIn: SWAP_IN.toString(),
    slippageBps: SWAP_SLIPPAGE_BPS,
  });
  const least = BigInt(quote.minimumReceive);
  console.log(
    `\n\`submit-token\` swaps ${ada(SWAP_IN)} for ${tusdm(BigInt(quote.expectedOut))} now ` +
      `(at least ${tusdm(least)}, ${quote.priceImpactBps} bps impact), then funds a month of ` +
      `${tusdm(TOKEN_SALARY)} for Ann and Ben with the fee in tUSDM. ` +
      (least >= TOKEN_NEEDED
        ? `Enough: ${tusdm(TOKEN_NEEDED)} needed.`
        : `Not enough: ${tusdm(TOKEN_NEEDED)} needed; raise SWAP_IN.`),
  );
  console.log("Nothing was sent.");
}

// ---------------------------------------------------------------------- submit

type Row = { step: string; txHash: string; bytes?: number; fee?: bigint };

async function submit(mode: "ada" | "token") {
  const token = mode === "token";
  const chain: Chain = await preprodChain();
  const alice = await walletAt("Alice", 0);
  const ann = await walletAt("Ann", 1);
  const ben = await walletAt("Ben", 2);
  const report: Row[] = [];
  const note = (row: Row) => {
    report.push(row);
    const size = row.bytes
      ? `, ${row.bytes.toLocaleString("en")} B, fee ${ada(row.fee ?? 0n)}`
      : "";
    console.log(`✓ ${row.step}: ${row.txHash}${size}\n  ${scan(row.txHash)}`);
  };

  const aliceUtxos = await chain.utxosAt(alice.address);
  if (total(aliceUtxos) < NEEDED) {
    throw new Error(
      `Alice holds ${ada(total(aliceUtxos))}, ${ada(NEEDED)} needed: ask the faucet (${FAUCET})`,
    );
  }

  /** Alice pays outputs from her wallet, signs, sends once and waits for her change. */
  async function alicePays(outs: { address: string; lovelace: bigint }[], step: string) {
    const utxos = await chain.utxosAt(alice.address);
    const built = await chain.builder.build(
      outs.map((o) => output({ address: o.address, value: { lovelace: o.lovelace } })),
      { payer: { changeAddress: alice.address, utxos: utxos.map(cborOf) } },
    );
    await built.addWitnesses(await alice.mesh.signTx(built.tx, true));
    await built.submit();
    await until(
      `${step} to land`,
      () => chain.confirm(built.txHash, alice.address),
      (y) => y,
    );
    note({
      step,
      txHash: built.txHash,
      bytes: built.tx.length / 2,
      fee: deserializeTx(built.tx).toCore().body.fee,
    });
    return built.txHash;
  }

  /** Waits until the indexer serves the wallet's change from `txHash`. */
  const changeFrom = (w: Wallet, txHash: string) =>
    until(
      `${w.name}'s change from ${txHash}`,
      () => chain.utxosAt(w.address),
      (us) => us.some((u) => u.input.txHash === txHash),
    );

  // 1. The employees' wallets get their float, in one payment (which also leaves Alice with a
  //    collateral apart from her other UTxOs).
  const topUps: { address: string; lovelace: bigint }[] = [];
  for (const w of [ann, ben]) {
    const has = total(await chain.utxosAt(w.address));
    if (has < EMPLOYEE_FLOAT)
      topUps.push({ address: w.address, lovelace: EMPLOYEE_FLOAT - has + ADA });
  }
  if (topUps.length > 0 || aliceUtxos.length < 2) {
    const tx = await alicePays(
      topUps.length > 0 ? topUps : [{ address: alice.address, lovelace: 5n * ADA }],
      topUps.length > 0 ? "Employees' wallets topped up" : "Alice's wallet split",
    );
    await changeFrom(alice, tx);
  }

  // 2. The API on a database of its own.
  process.env.NODE_ENV = "test"; // quiet request logs
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const dataDir = `.data/payroll-preprod-${stamp}`;
  mkdirSync(dataDir, { recursive: true });
  const handle = createDb({ dataDir });
  await handle.migrate();
  const app = await buildApp({
    env: { CORS_ORIGINS: "http://localhost:3000", CARDANO_NETWORK: "preprod" },
    db: handle.db,
    chain,
    reconcileIntervalMs: 0,
    fee: {
      address: alice.address,
      adaUsd: "0.45",
      usdTokens: token ? { [TUSDM]: TUSDM_DECIMALS } : {},
    },
  });
  console.log(`Database: backend/${dataDir}`);

  let cookie = "";
  let treasuryAddress = "";
  const send = async <T>(
    method: "GET" | "POST",
    url: string,
    payload?: object,
    as: string = cookie,
  ) => {
    const res = await app.inject({ method, url, payload, headers: as ? { cookie: as } : {} });
    if (res.statusCode !== 200) {
      const error = new Error(`${method} ${url}: ${res.statusCode} ${res.body}`);
      Object.assign(error, { code: (res.json() as { code?: string }).code });
      throw error;
    }
    return { json: res.json() as T, cookies: res.cookies };
  };
  const sessionOf = (cookies: { name: string; value: string }[]) => {
    const session = cookies.find((c) => c.name === "khoom_session");
    if (!session) throw new Error("no session cookie");
    return `khoom_session=${session.value}`;
  };

  /** Signs a Cardano wallet in, as the dApp does with CIP-30 `signData`. */
  async function signIn(w: Wallet) {
    const { json: c } = await send<{ challengeId: string; message: string }>(
      "POST",
      "/api/auth/challenge",
      { chain: "cardano", address: w.address },
      "",
    );
    const proof = await w.mesh.signData(c.message, w.address);
    const verified = await send(
      "POST",
      "/api/auth/verify",
      { challengeId: c.challengeId, proof: { chain: "cardano", ...proof } },
      "",
    );
    return sessionOf(verified.cookies);
  }

  /** Links the user a key signed in as to a member row, as accepting an invitation does. */
  async function link(memberId: string, walletKey: string) {
    const [row] = await handle.db.select().from(userWallets).where(eq(userWallets.key, walletKey));
    if (!row) throw new Error(`no user for ${walletKey}`);
    await handle.db.update(members).set({ userId: row.userId }).where(eq(members.id, memberId));
  }

  /** The signed transaction the backend sent, as it stored it: size and fee. */
  async function measure(transactionId: string) {
    const [row] = await handle.db
      .select()
      .from(transactions)
      .where(eq(transactions.id, transactionId));
    if (!row?.builtRecord) return {};
    const sent = await chain.builder.restore(JSON.parse(row.builtRecord));
    return { bytes: sent.tx.length / 2, fee: deserializeTx(sent.tx).toCore().body.fee };
  }

  /** Follows a sent transaction until the chain settles it; anything but confirmed stops here. */
  async function landed(id: string, as = cookie) {
    const final = await until(
      `transaction ${id}`,
      async () =>
        (await send<TransactionDetail>("GET", `/api/transactions/${id}`, undefined, as)).json,
      (t) => !["submitted", "awaiting_signatures"].includes(t.status),
    );
    if (final.status !== "confirmed") {
      throw new Error(`transaction ${id} is ${final.status}: ${JSON.stringify(final.error)}`);
    }
    return final;
  }

  try {
    // 3. Alice, her organization, Eve as second signer, Ann and Ben as employees.
    cookie = await signIn(alice);
    const { json: org } = await send<OrganizationSummary>("POST", "/api/organizations", {
      name: token ? "Khoom tUSDM payroll on preprod" : "Khoom payroll on preprod",
      displayName: "Alice",
      signerWallet: { chain: "cardano", key: alice.keyHash },
    });
    const [me] = await handle.db.select().from(members).where(eq(members.organizationId, org.id));
    if (!me) throw new Error("Alice is not a member");
    const employee = (displayName: string, w: Wallet) => ({
      organizationId: org.id,
      displayName,
      isEmployee: true,
      payoutAddress: w.address,
      salaryUnit: token ? TUSDM : "lovelace",
      salaryQuantity: (token ? TOKEN_SALARY : SALARY).toString(),
    });
    const [eve, annMember, benMember] = await handle.db
      .insert(members)
      .values([
        {
          organizationId: org.id,
          displayName: "Eve",
          isSigner: true,
          signerType: "ethereum" as const,
          signerKey: ETH_SIGNER,
        },
        employee("Ann", ann),
        employee("Ben", ben),
      ])
      .returning();
    if (!eve || !annMember || !benMember) throw new Error("could not seed the members");
    const employeeIds = [annMember.id, benMember.id];

    const { json: c } = await send<{ challengeId: string; message: string }>(
      "POST",
      "/api/auth/challenge",
      { chain: "ethereum", address: ethereumAddress(ETH_SIGNER) },
      "",
    );
    const eveVerified = await send(
      "POST",
      "/api/auth/verify",
      {
        challengeId: c.challengeId,
        proof: { chain: "ethereum", signature: ethereumWalletSign(ETH_PRIVATE, c.message) },
      },
      "",
    );
    const eveCookie = sessionOf(eveVerified.cookies);
    await link(eve.id, ETH_SIGNER);
    const annCookie = await signIn(ann);
    await link(annMember.id, ann.keyHash);
    const benCookie = await signIn(ben);
    await link(benMember.id, ben.keyHash);

    // 4. The 2-of-2 treasury (Alice on Cardano, Eve on Ethereum), created and confirmed.
    const { json: created } = await send<CreatedAccount>(
      "POST",
      `/api/organizations/${org.id}/accounts`,
      {
        signerMemberIds: [me.id, eve.id],
        threshold: 2,
        stake: "self",
        name: "Payroll treasury",
        wallet: walletContext(alice.address, await chain.utxosAt(alice.address)),
      },
    );
    const { account, transaction } = created;
    treasuryAddress = account.address;
    await send<UnsignedTransaction>("POST", `/api/transactions/${transaction.id}/witnesses`, {
      witness: await alice.mesh.signTx(transaction.unsignedCbor, true),
    });
    const creation = await until(
      "the treasury creation",
      async () =>
        (await send<UnsignedTransaction>("GET", `/api/transactions/${transaction.id}`)).json,
      (t) => t.status === "confirmed" || t.status === "failed",
    );
    if (creation.status !== "confirmed") throw new Error(`the creation is ${creation.status}`);
    const creationHash = (creation.txHash ?? transaction.txHash) as string;
    note({
      step: "Treasury created (2 of 2: Cardano + Ethereum)",
      txHash: creationHash,
      ...(await measure(transaction.id)),
    });
    console.log(`  treasury ${account.address}`);
    await changeFrom(alice, creationHash);

    // 5. Alice's deposit.
    const deposit = await alicePays(
      [{ address: account.address, lovelace: token ? TOKEN_DEPOSIT : DEPOSIT }],
      "Deposit to the treasury",
    );
    await changeFrom(alice, deposit);
    await until(
      "the deposit at the treasury",
      () => chain.utxosAt(account.address),
      (us) => us.some((u) => u.input.txHash === deposit),
    );

    /**
     * A treasury proposal through the whole M4 flow: preview, propose with Alice and Eve, Eve
     * approves the digest, Alice prepares the final transaction from her wallet, signs it, and it
     * is followed to confirmed. A preview refused because the indexer has not caught up yet is
     * asked again.
     */
    async function proposal(
      kind: "payroll_funding" | "reward_funding" | "reclaim" | "spend" | "swap",
      request: object,
      step: string,
    ) {
      const approverMemberIds = [me!.id, eve!.id];
      const reviewed = await until(
        `the ${kind} preview`,
        async () => {
          try {
            return (
              await send<TransactionPreview>(
                "POST",
                `/api/accounts/${account.id}/transactions/preview`,
                {
                  kind,
                  request,
                  approverMemberIds,
                },
              )
            ).json;
          } catch (error) {
            const code = (error as { code?: string }).code;
            if (code === "PAYROLL_OUT_OF_SYNC" || code === "INSUFFICIENT_TREASURY_FUNDS")
              return null;
            throw error;
          }
        },
        (p) => p !== null,
      );
      if (!reviewed) throw new Error("no preview");
      const { json: proposed } = await send<TransactionDetail>(
        "POST",
        `/api/accounts/${account.id}/transactions`,
        { kind, request, approverMemberIds, previewHash: reviewed.previewHash },
      );
      const { json: approved } = await send<TransactionDetail>(
        "POST",
        `/api/transactions/${proposed.id}/approvals`,
        { signature: ethereumWalletSign(ETH_PRIVATE, proposed.approvalMessage ?? "") },
        eveCookie,
      );
      if (approved.phase !== "ready_to_build") throw new Error(`${step}: not ready to build`);
      const { json: prepared } = await send<TransactionDetail>(
        "POST",
        `/api/transactions/${proposed.id}/build`,
        { wallet: walletContext(alice.address, await chain.utxosAt(alice.address)) },
      );
      if (!prepared.built) throw new Error(`${step}: nothing built`);
      await send<TransactionDetail>("POST", `/api/transactions/${proposed.id}/witnesses`, {
        witness: await alice.mesh.signTx(prepared.built.cbor, true),
      });
      const final = await landed(proposed.id);
      const txHash = final.txHash as string;
      note({ step, txHash, ...(await measure(proposed.id)) });
      await changeFrom(alice, txHash);
      return { reviewed, txHash };
    }

    if (token) {
      await tokenWalkThrough();
      return;
    }

    /**
     * The tUSDM walk-through: swap, a month of salaries in tUSDM with the fee in tUSDM, a claim,
     * a reclaim, and everything back to Alice.
     */
    async function tokenWalkThrough() {
      const tokenAt = (us: UTxO[]) =>
        us.reduce(
          (n, u) => n + BigInt(u.output.amount.find((a) => a.unit === TUSDM)?.quantity ?? "0"),
          0n,
        );
      const before = tokenAt(await chain.utxosAt(account.address));

      // T1. The swap: ADA for tUSDM on Minswap V2, approved like any other spend.
      const swap = await proposal(
        "swap",
        {
          unitIn: "lovelace",
          unitOut: TUSDM,
          amountIn: SWAP_IN.toString(),
          slippageBps: SWAP_SLIPPAGE_BPS,
          purpose: "tUSDM for the salaries",
        },
        `Swap of ${ada(SWAP_IN)} for tUSDM on Minswap V2 (order)`,
      );
      const order = swap.reviewed.summary as SwapSummary;
      console.log(
        `  expected ${tusdm(BigInt(order.expectedOut))}, at least ${tusdm(BigInt(order.minimumReceive))}; ` +
          `order at ${order.orderAddress}`,
      );

      // T2. Minswap's batcher fills the order and pays the treasury; a refund (price moved past
      //     the slippage) brings no tUSDM and stops here.
      const filled = await until(
        "Minswap's batcher to fill the order",
        () => chain.utxosAt(account.address),
        (us) => tokenAt(us) > before,
        30,
      );
      const fill = filled.find((u) =>
        u.output.amount.some((a) => a.unit === TUSDM && BigInt(a.quantity) > 0n),
      );
      if (!fill) throw new Error("no tUSDM UTxO at the treasury");
      const bought = tokenAt(filled) - before;
      note({
        step: `Minswap's batcher fills the order: ${tusdm(bought)} to the treasury`,
        txHash: fill.input.txHash,
      });
      if (bought < TOKEN_NEEDED)
        throw new Error(`${tusdm(bought)} bought, ${tusdm(TOKEN_NEEDED)} needed`);

      // T3. The run in tUSDM: one month for Ann and Ben, the Khoom fee in tUSDM.
      const run = await proposal(
        "payroll_funding",
        {
          unit: TUSDM,
          firstPayday: new Date().toISOString().slice(0, 10),
          months: 1,
          memberIds: employeeIds,
          label: "Preprod tUSDM payroll",
          feeUnit: TUSDM,
        },
        "Payroll run in tUSDM: 1 month × 2 employees, the Khoom fee in tUSDM",
      );
      const summary = run.reviewed.summary as PayrollFundingSummary;
      console.log(`  payday ${summary.paydays.join(", ")}; fee ${JSON.stringify(summary.fee)}`);
      const month = `${run.txHash}#0`;

      // T4. Ann claims her tUSDM from her own wallet.
      const { json: claim } = await send<TransactionDetail>(
        "POST",
        `/api/payrolls/${encodeURIComponent(month)}/claims`,
        { wallet: walletContext(ann.address, await chain.utxosAt(ann.address)) },
        annCookie,
      );
      if (!claim.built) throw new Error("the claim was not built");
      await send<TransactionDetail>(
        "POST",
        `/api/transactions/${claim.id}/witnesses`,
        { witness: await ann.mesh.signTx(claim.built.cbor, true) },
        annCookie,
      );
      const claimed = await landed(claim.id, annCookie);
      note({
        step: `Ann claims ${tusdm(TOKEN_SALARY)} from her wallet`,
        txHash: claimed.txHash as string,
        ...(await measure(claim.id)),
      });

      // T5. The company takes back Ben's unclaimed salary.
      await proposal(
        "reclaim",
        { payrollId: month },
        "Reclaim of the month (Ben's tUSDM, unclaimed)",
      );

      // T6. The treasury pays its ADA and tUSDM back to Alice.
      const balance = await until(
        "the treasury's balance with nothing reserved",
        async () => (await send<AccountBalance>("GET", `/api/accounts/${account.id}/balance`)).json,
        (b) => b.reservedAssets.length === 0,
      );
      const assets = balance.availableAssets
        .filter((a) => a.unit === "lovelace" || a.unit === TUSDM)
        .map((a) => ({ unit: a.unit, quantity: a.quantity }));
      await proposal(
        "spend",
        { recipient: alice.address, assets },
        `The treasury pays ${assets.map((a) => (a.unit === TUSDM ? tusdm(BigInt(a.quantity)) : ada(BigInt(a.quantity)))).join(" and ")} back to Alice`,
      );

      writeReport("Payroll in tUSDM on preprod through the API, after a Minswap swap");
    }

    // 6. The run: two months for Ann and Ben, with the Khoom fee.
    const run = await proposal(
      "payroll_funding",
      {
        unit: "lovelace",
        firstPayday: new Date().toISOString().slice(0, 10),
        months: MONTHS,
        memberIds: [annMember.id, benMember.id],
        label: "Preprod payroll",
      },
      `Payroll run: ${MONTHS} months × 2 employees, with the Khoom fee`,
    );
    const summary = run.reviewed.summary as PayrollFundingSummary;
    console.log(`  paydays ${summary.paydays.join(", ")}; fee ${JSON.stringify(summary.fee)}`);
    const month1 = `${run.txHash}#0`;
    const month2 = `${run.txHash}#1`;

    // 7. Ann claims month 1 from her own wallet.
    const { json: claim } = await send<TransactionDetail>(
      "POST",
      `/api/payrolls/${encodeURIComponent(month1)}/claims`,
      { wallet: walletContext(ann.address, await chain.utxosAt(ann.address)) },
      annCookie,
    );
    if (!claim.built) throw new Error("the claim was not built");
    await send<TransactionDetail>(
      "POST",
      `/api/transactions/${claim.id}/witnesses`,
      { witness: await ann.mesh.signTx(claim.built.cbor, true) },
      annCookie,
    );
    const claimed = await landed(claim.id, annCookie);
    note({
      step: "Ann claims month 1 from her wallet",
      txHash: claimed.txHash as string,
      ...(await measure(claim.id)),
    });

    // 8. The company takes back Ben's unclaimed month 1, then the whole of month 2.
    const back1 = await proposal(
      "reclaim",
      { payrollId: month1 },
      "Reclaim of month 1 (Ben's salary, unclaimed)",
    );
    console.log(
      `  returned ${JSON.stringify((back1.reviewed.summary as ReclaimSummary).returned)}`,
    );
    await proposal("reclaim", { payrollId: month2 }, "Reclaim of month 2 (untouched)");

    // 9. A reward drop: Ben and Alice by address, two monthly unlocks from today. Ben claims the
    //    first from his wallet as a recipient (the drop's leaf has no member); the company takes
    //    back the rest of both unlocks.
    const drop = await proposal(
      "reward_funding",
      {
        unit: "lovelace",
        csv: `address,amount\n${ben.address},${Number(DROP_BEN) / 1e6}\n${alice.address},${Number(DROP_ALICE) / 1e6}\n`,
        schedule: {
          firstUnlock: new Date().toISOString().slice(0, 10),
          unlocks: 2,
          everyMonths: 1,
        },
        label: "Preprod drop",
      },
      "Reward drop: 2 recipients × 2 monthly unlocks, with the Khoom fee",
    );
    const dropSummary = drop.reviewed.summary as RewardFundingSummary;
    console.log(
      `  unlocks ${dropSummary.unlocks.map((u) => u.date).join(", ")}; fee ${JSON.stringify(dropSummary.fee)}`,
    );
    const unlock1 = `${drop.txHash}#0`;
    const unlock2 = `${drop.txHash}#1`;
    const { json: reward } = await send<TransactionDetail>(
      "POST",
      `/api/payrolls/${encodeURIComponent(unlock1)}/claims`,
      { wallet: walletContext(ben.address, await chain.utxosAt(ben.address)) },
      benCookie,
    );
    if (!reward.built) throw new Error("the reward claim was not built");
    await send<TransactionDetail>(
      "POST",
      `/api/transactions/${reward.id}/witnesses`,
      { witness: await ben.mesh.signTx(reward.built.cbor, true) },
      benCookie,
    );
    const rewarded = await landed(reward.id, benCookie);
    note({
      step: "Ben claims the drop's first unlock from his wallet",
      txHash: rewarded.txHash as string,
      ...(await measure(reward.id)),
    });
    await proposal(
      "reclaim",
      { payrollId: unlock1 },
      "Reclaim of the drop's first unlock (Alice's, unclaimed)",
    );
    await proposal(
      "reclaim",
      { payrollId: unlock2 },
      "Reclaim of the drop's second unlock (locked)",
    );

    // 10. The treasury pays what it can spend back to Alice.
    const balance = await until(
      "the treasury's balance with nothing reserved",
      async () => (await send<AccountBalance>("GET", `/api/accounts/${account.id}/balance`)).json,
      (b) => b.reservedAssets.length === 0,
    );
    const spendable = BigInt(
      balance.availableAssets.find((a) => a.unit === "lovelace")?.quantity ?? "0",
    );
    await proposal(
      "spend",
      { recipient: alice.address, unit: "lovelace", quantity: spendable.toString() },
      `The treasury pays ${ada(spendable)} back to Alice`,
    );

    // 11. The report, for PROGRESS.
    writeReport("Payroll and reward drop on preprod through the API");
  } finally {
    await app.close();
    await handle.close();
  }

  /** The report, for PROGRESS: every transaction with its size, fee and Cardanoscan link. */
  function writeReport(title: string) {
    const lines = [
      `${title}, ${new Date().toISOString().slice(0, 10)}`,
      "",
      "| Step | Size | Fee | Transaction |",
      "|---|---:|---:|---|",
      ...report.map(
        (r) =>
          `| ${r.step} | ${r.bytes ? `${r.bytes.toLocaleString("en")} B` : ""} | ${r.fee ? ada(r.fee) : ""} | [${r.txHash.slice(0, 12)}…](${scan(r.txHash)}) |`,
      ),
      "",
      `Treasury: ${treasuryAddress}`,
    ];
    writeFileSync(`${dataDir}/report.md`, `${lines.join("\n")}\n`);
    console.log(`\n${lines.join("\n")}\n\nReport: backend/${dataDir}/report.md`);
  }
}

const arg = process.argv[2]?.trim();
(arg === "submit" ? submit("ada") : arg === "submit-token" ? submit("token") : plan()).catch(
  (error) => {
    console.error(
      `✗ ${redact(error instanceof Error ? (error.stack ?? error.message) : String(error))}`,
    );
    process.exit(1);
  },
);
