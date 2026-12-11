// The treasury walk-through on a local Yaci DevKit devnet, through the API: an admin previews
// and creates a 2-of-3 treasury (two Cardano signers, one Ethereum), signs the creation with
// `signTx(cbor, true)` as the dApp does, follows it to `confirmed`, sees the treasury `active`,
// and sees a plain payment from an unrelated wallet (the devnet faucet) in its balance. Then
// the treasury pays: Alice proposes an ADA payment to Bob approved by {Alice, Eve (Ethereum)},
// Eve approves the digest with her Ethereum wallet, Alice prepares the final transaction with
// her wallet and signs it, and the backend submits it and follows it to `confirmed`. A second
// payment is approved by two Cardano signers, Alice and Bob. Last, a treasury created with spend
// rules (`unlock_after` in the past, `spend_limit`) refuses a payment over its limit and pays
// one within it, its final transaction running both rule scripts.
//
// The chain is the real one the server would create from the environment, pointed at the
// devnet. Runs only when INDEXER_URL and YACI_ADMIN_URL are set (`just test-integration` sets
// them; so does `just -f devnet/Justfile dev`, in the root .env); otherwise it is skipped.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type {
  AccountBalance,
  AccountPreview,
  CreatedAccount,
  OrganizationSummary,
  TransactionDetail,
  TransactionPreview,
  TreasuryAccount,
  UnsignedTransaction,
} from "@khoom/model";
import {
  cardanoTestWallet,
  ethereumWalletSign,
  registerScriptStake,
  ruleScript,
} from "@khoom/off-chain";
import type { DevnetProvider } from "@khoom/off-chain/node";
import { collateral, MeshWallet, type UTxO } from "@meshsdk/core";
import { deserializeTx, toTxUnspentOutput } from "@meshsdk/core-cst";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Chain, createChain } from "../src/chain/provider.ts";
import { members, userWallets } from "../src/db/schema.ts";
import { testApp } from "./helpers/app.ts";
import {
  type CardanoTestWallet,
  ethKey,
  ethPublicKeyOf,
  signInCardano,
  signInEthereum,
} from "./helpers/auth.ts";

/** The root .env under the process environment, as the off-chain devnet test reads them. */
function readEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  const path = resolve(import.meta.dirname, "..", "..", ".env");
  if (existsSync(path)) {
    for (const line of readFileSync(path, "utf-8").split(/\r?\n/)) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line);
      if (m?.[1] && m[2] !== undefined) env[m[1]] = m[2].trim();
    }
  }
  for (const [key, value] of Object.entries(process.env)) if (value) env[key] = value;
  return env;
}

const env = readEnv();
const enabled = !!env.INDEXER_URL && !!env.YACI_ADMIN_URL;
const CHAIN_TIMEOUT = 300_000;
const ADA = 1_000_000n;
const EVE_KEY = ethKey("55");
const ETH_SIGNER = ethPublicKeyOf(EVE_KEY);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const lovelaceOf = (us: readonly UTxO[]) =>
  us.reduce(
    (n, u) => n + BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0"),
    0n,
  );

describe.skipIf(!enabled)("treasury walk-through (Yaci devnet)", { timeout: CHAIN_TIMEOUT }, () => {
  let chain: Chain;
  let harness: Awaited<ReturnType<typeof testApp>>;
  let app: FastifyInstance;
  let alice: CardanoTestWallet;
  /** Alice's wallet as the browser has it: the same mnemonic, answering `signTx`. */
  let aliceWallet: MeshWallet;
  let bob: CardanoTestWallet;
  let bobWallet: MeshWallet;
  let cookie: string;
  /** The treasury the first test creates; the payments spend from it. */
  let account: TreasuryAccount | undefined;
  let org: OrganizationSummary;
  let ids: { alice: string; bob: string; eve: string };

  const send = (method: "GET" | "POST", url: string, payload?: object, as = cookie) =>
    app.inject({ method, url, payload, headers: { cookie: as } });

  /** Waits until `check` holds, polling every two seconds. */
  async function until<T>(what: string, read: () => Promise<T>, check: (v: T) => boolean) {
    let last: T | undefined;
    for (let i = 0; i < 60; i++) {
      last = await read();
      if (check(last)) return last;
      await sleep(2000);
    }
    throw new Error(`timed out waiting for ${what}; last: ${JSON.stringify(last)}`);
  }

  /** The faucet, retried: it fails now and then while another test uses it. */
  async function topup(address: string, ada: number) {
    const faucet = chain.provider as DevnetProvider;
    for (let attempt = 1; ; attempt++) {
      try {
        await faucet.addressTopup(address, String(ada));
        return;
      } catch (error) {
        if (attempt === 10) throw error;
        await sleep(3000);
      }
    }
  }

  beforeAll(async () => {
    chain = await createChain({
      CARDANO_NETWORK: "preprod",
      DEMETER_API_KEY: "",
      INDEXER_URL: env.INDEXER_URL ?? "",
      YACI_ADMIN_URL: env.YACI_ADMIN_URL ?? "",
    });
    harness = await testApp({ chain });
    app = harness.app;

    // Fresh keys every run, so a persistent devnet carries nothing over from the last one.
    const words = MeshWallet.brew() as string[];
    alice = await cardanoTestWallet(words);
    aliceWallet = new MeshWallet({ networkId: 0, key: { type: "mnemonic", words } });
    await aliceWallet.init();
    const bobWords = MeshWallet.brew() as string[];
    bob = await cardanoTestWallet(bobWords);
    bobWallet = new MeshWallet({ networkId: 0, key: { type: "mnemonic", words: bobWords } });
    await bobWallet.init();

    cookie = await signInCardano(app, alice);
    const created = await send("POST", "/api/organizations", {
      name: "Acme",
      displayName: "Alice",
      signerWallet: { chain: "cardano", key: alice.keyHash },
    });
    expect(created.statusCode, created.body).toBe(200);
    org = created.json() as OrganizationSummary;
    // Two more accepted signers, as if they had answered their invitations.
    const [aliceMember] = await harness.db.select().from(members);
    const [bobMember, eveMember] = await harness.db
      .insert(members)
      .values([
        {
          organizationId: org.id,
          displayName: "Bob",
          isSigner: true,
          signerType: "cardano",
          signerKey: bob.keyHash,
        },
        {
          organizationId: org.id,
          displayName: "Eve",
          isSigner: true,
          signerType: "ethereum",
          signerKey: ETH_SIGNER,
        },
      ])
      .returning();
    if (!aliceMember || !bobMember || !eveMember) throw new Error("no members");
    ids = { alice: aliceMember.id, bob: bobMember.id, eve: eveMember.id };

    // Two UTxOs in Alice's wallet: one becomes the seed, the other is her collateral.
    await topup(alice.address, 100);
    await topup(alice.address, 10);
    await until(
      "Alice's funds",
      () => chain.utxosAt(alice.address),
      (us) => us.length >= 2,
    );
  }, CHAIN_TIMEOUT);

  afterAll(async () => {
    await harness?.[Symbol.asyncDispose]();
  });

  /** What the dApp sends: the change address, the UTxOs and the collateral, CIP-30 CBOR. */
  async function walletContext() {
    const utxos = await chain.utxosAt(alice.address);
    const cbor = (u: UTxO) => toTxUnspentOutput(u).toCbor();
    const collateral = utxos
      .filter((u) => u.output.amount.length === 1 && lovelaceOf([u]) >= 5n * ADA)
      .sort((a, b) => (lovelaceOf([a]) < lovelaceOf([b]) ? -1 : 1))
      .slice(0, 1);
    return {
      changeAddress: alice.address,
      utxos: utxos.map(cbor),
      collateral: collateral.map(cbor),
    };
  }

  it("creates a 2-of-3 treasury, confirms it, and shows a deposit in its balance", async () => {
    const choice = { signerMemberIds: [ids.alice, ids.bob, ids.eve], threshold: 2, stake: "self" };

    // 1. The preview states the cost from the devnet's protocol parameters.
    const previewRes = await send("POST", `/api/organizations/${org.id}/accounts/preview`, choice);
    expect(previewRes.statusCode, previewRes.body).toBe(200);
    const preview = previewRes.json() as AccountPreview;
    expect(preview.signers.map((s) => s.chain)).toEqual(["cardano", "cardano", "ethereum"]);

    // 2. Creating it returns the unsigned transaction, built on the devnet's UTxOs.
    const createRes = await send("POST", `/api/organizations/${org.id}/accounts`, {
      ...choice,
      name: "Operations",
      wallet: await walletContext(),
    });
    expect(createRes.statusCode, createRes.body).toBe(200);
    const { account: made, transaction } = createRes.json() as CreatedAccount;
    account = made;
    expect(made.status).toBe("creating");
    expect(transaction.requiredCardanoSigners).toEqual([alice.keyHash]);
    const body = deserializeTx(transaction.unsignedCbor).body();
    expect(body.outputs()[0]?.amount().coin().toString()).toBe(preview.cost.settingsOutput);
    const registrations = (body.certs()?.values() ?? [])
      .map((c) => c.asRegistrationCert()?.stakeCredential())
      .filter((c) => c !== undefined);
    expect(registrations.map((c) => c.hash)).toEqual([made.scriptHash]);

    // 3. Alice signs it in her wallet; with her witness it is complete and goes out.
    const witness = await aliceWallet.signTx(transaction.unsignedCbor, true);
    const signed = await send("POST", `/api/transactions/${transaction.id}/witnesses`, {
      witness,
    });
    expect(signed.statusCode, signed.body).toBe(200);
    expect((signed.json() as UnsignedTransaction).status).toBe("submitted");

    // 4. Reading it follows it to the chain.
    const confirmed = await until(
      "the creation to confirm",
      async () =>
        (await send("GET", `/api/transactions/${transaction.id}`)).json() as UnsignedTransaction,
      (t) => t.status !== "submitted",
    );
    expect(confirmed.status).toBe("confirmed");
    const active = (await send("GET", `/api/accounts/${made.id}`)).json() as TreasuryAccount;
    expect(active.status).toBe("active");
    expect(active.settings.threshold).toBe(2);

    // 5. A deposit is a plain payment to the address, here from the faucet.
    await topup(made.address, 25);
    await until(
      "the deposit",
      () => chain.utxosAt(made.address),
      (us) => us.length >= 2,
    );
    const balanceRes = await send("GET", `/api/accounts/${made.id}/balance`);
    expect(balanceRes.statusCode, balanceRes.body).toBe(200);
    const balance = balanceRes.json() as AccountBalance;
    expect(balance.utxoCount).toBe(2);
    expect(balance.utxos.filter((u) => u.holdsSettings)).toHaveLength(1);
    const lovelace = balance.assets.find((a) => a.unit === "lovelace")?.quantity;
    expect(BigInt(lovelace ?? "0")).toBe(BigInt(preview.cost.settingsOutput) + 25n * ADA);
  });

  /** Signs a member in and links their user to their member row, as accepting an invitation does. */
  async function link(memberId: string, signIn: () => Promise<string>, key: string) {
    const memberCookie = await signIn();
    const [wallet] = await harness.db.select().from(userWallets).where(eq(userWallets.key, key));
    if (!wallet) throw new Error("no wallet after sign-in");
    await harness.db.update(members).set({ userId: wallet.userId }).where(eq(members.id, memberId));
    return memberCookie;
  }

  /** Alice previews and publishes an ADA payment to Bob, approved by `approvers`. */
  async function propose(quantity: bigint, approvers: string[]) {
    if (!account) throw new Error("the treasury was not created");
    const request = { recipient: bob.address, unit: "lovelace", quantity: quantity.toString() };
    const previewRes = await send("POST", `/api/accounts/${account.id}/transactions/preview`, {
      kind: "spend",
      request,
      approverMemberIds: approvers,
    });
    expect(previewRes.statusCode, previewRes.body).toBe(200);
    const reviewed = previewRes.json() as TransactionPreview;
    expect(reviewed.participants.map((p) => p.memberId).sort()).toEqual([...approvers].sort());
    const createRes = await send("POST", `/api/accounts/${account.id}/transactions`, {
      kind: "spend",
      request,
      approverMemberIds: approvers,
      previewHash: reviewed.previewHash,
    });
    expect(createRes.statusCode, createRes.body).toBe(200);
    return createRes.json() as TransactionDetail;
  }

  /** Alice prepares the final transaction with her wallet as it is now. */
  async function prepare(id: string) {
    const res = await send("POST", `/api/transactions/${id}/build`, {
      wallet: await walletContext(),
    });
    expect(res.statusCode, res.body).toBe(200);
    const built = res.json() as TransactionDetail;
    expect(built.status).toBe("awaiting_signatures");
    if (!built.built) throw new Error("no built transaction");
    return built.built;
  }

  /** Follows a submitted transaction to the chain, and waits until the treasury shows it. */
  async function confirmed(id: string, treasuryLovelace: bigint) {
    if (!account) throw new Error("the treasury was not created");
    const final = await until(
      "the payment to confirm",
      async () => (await send("GET", `/api/transactions/${id}`)).json() as TransactionDetail,
      (t) => t.status !== "submitted",
    );
    expect(final.status).toBe("confirmed");
    const url = `/api/accounts/${account.id}/balance`;
    // The balance is served again for a while: read until it shows the spend.
    const balance = await until(
      "the treasury balance after the payment",
      async () => (await send("GET", url)).json() as AccountBalance,
      (b) =>
        BigInt(b.assets.find((a) => a.unit === "lovelace")?.quantity ?? "0") === treasuryLovelace,
    );
    expect(balance.utxos.filter((u) => u.reservedByTransactionId !== null)).toEqual([]);
    expect(balance.reservedAssets).toEqual([]);
    expect(balance.utxos.filter((u) => u.holdsSettings)).toHaveLength(1);
    return final;
  }

  const treasuryLovelace = async () => {
    if (!account) throw new Error("the treasury was not created");
    return lovelaceOf(await chain.utxosAt(account.address));
  };

  it("pays from the treasury with a Cardano and an Ethereum approval", async () => {
    if (!account) throw new Error("the treasury was not created");
    const amount = 10n * ADA;
    const before = await treasuryLovelace();
    const bobBefore = lovelaceOf(await chain.utxosAt(bob.address));

    // 1. Alice proposes; the treasury's input is reserved and the digest fixed.
    const proposal = await propose(amount, [ids.alice, ids.eve]);
    expect(proposal.status).toBe("awaiting_approvals");
    expect(proposal.phase).toBe("external_approvals");
    expect(proposal.approvalMessage).toBe(proposal.digest?.toUpperCase());

    // 2. Eve signs in with her Ethereum wallet and approves the exact message.
    const eveCookie = await link(ids.eve, () => signInEthereum(app, EVE_KEY), ETH_SIGNER);
    const approved = await send(
      "POST",
      `/api/transactions/${proposal.id}/approvals`,
      { signature: ethereumWalletSign(EVE_KEY, proposal.approvalMessage as string) },
      eveCookie,
    );
    expect(approved.statusCode, approved.body).toBe(200);
    expect((approved.json() as TransactionDetail).phase).toBe("ready_to_build");

    // 3. Alice prepares it with her wallet (fee and collateral are hers) and signs it.
    const built = await prepare(proposal.id);
    expect(built.requiredKeys).toContain(alice.keyHash);
    const witness = await aliceWallet.signTx(built.cbor, true);
    const signed = await send("POST", `/api/transactions/${proposal.id}/witnesses`, { witness });
    expect(signed.statusCode, signed.body).toBe(200);
    expect((signed.json() as TransactionDetail).status).toBe("submitted");

    // 4. The backend follows it to the chain; the treasury paid exactly the amount.
    await confirmed(proposal.id, before - amount);
    const bobAfter = await until(
      "Bob's payment",
      async () => lovelaceOf(await chain.utxosAt(bob.address)),
      (n) => n >= bobBefore + amount,
    );
    expect(bobAfter).toBe(bobBefore + amount);
  });

  it("pays from the treasury with two Cardano signers", async () => {
    if (!account) throw new Error("the treasury was not created");
    const amount = 5n * ADA;
    const before = await treasuryLovelace();
    const bobBefore = lovelaceOf(await chain.utxosAt(bob.address));

    const proposal = await propose(amount, [ids.alice, ids.bob]);
    // Nobody to wait for outside Cardano: Alice prepares it at once.
    expect(proposal.phase).toBe("ready_to_build");
    const built = await prepare(proposal.id);
    expect(built.requiredKeys).toEqual(expect.arrayContaining([alice.keyHash, bob.keyHash]));

    const first = await send("POST", `/api/transactions/${proposal.id}/witnesses`, {
      witness: await aliceWallet.signTx(built.cbor, true),
    });
    expect(first.statusCode, first.body).toBe(200);
    expect((first.json() as TransactionDetail).status).toBe("awaiting_signatures");

    const bobCookie = await link(ids.bob, () => signInCardano(app, bob), bob.keyHash);
    const second = await send(
      "POST",
      `/api/transactions/${proposal.id}/witnesses`,
      { witness: await bobWallet.signTx(built.cbor, true) },
      bobCookie,
    );
    expect(second.statusCode, second.body).toBe(200);
    expect((second.json() as TransactionDetail).status).toBe("submitted");

    await confirmed(proposal.id, before - amount);
    const bobAfter = await until(
      "Bob's second payment",
      async () => lovelaceOf(await chain.utxosAt(bob.address)),
      (n) => n >= bobBefore + amount,
    );
    expect(bobAfter).toBe(bobBefore + amount);
  });

  /**
   * Registers a rule's stake credential with Alice's wallet; already registered is fine: a
   * persistent devnet keeps it, and every treasury shares it.
   */
  async function registerRule(name: "unlock_after" | "spend_limit") {
    const ctx = await walletContext();
    const built = await chain.builder.build(
      [
        ...registerScriptStake({ script: ruleScript(name, chain.networkId), redeemer: 0n }),
        ...ctx.collateral.map((utxo) => collateral({ utxo })),
      ],
      { payer: { changeAddress: ctx.changeAddress, utxos: ctx.utxos } },
    );
    await built.addWitnesses(await aliceWallet.signTx(built.tx, true));
    try {
      await built.submit();
    } catch (error) {
      const text = `${(error as Error)?.message ?? ""} ${JSON.stringify(error)}`;
      if (/StakeKeyRegistered|StakeCredentialRegistered|already registered/i.test(text)) return;
      throw error;
    }
    await until(
      `the ${name} registration`,
      () => chain.confirm(built.txHash, alice.address),
      (landed) => landed,
    );
  }

  it("creates a treasury with spend rules, refuses a payment over the limit and pays within it", async () => {
    await topup(alice.address, 60);
    await until(
      "Alice's new funds",
      () => chain.utxosAt(alice.address),
      (us) => lovelaceOf(us) >= 60n * ADA,
    );
    await registerRule("unlock_after");
    await registerRule("spend_limit");

    // 1. Created with both rules: unlocked a minute ago, at most 8 ADA out per transaction.
    const unlockAt = new Date(Date.now() - 60_000).toISOString();
    const spendRules = [
      { kind: "unlock_after", unlockAt },
      { kind: "spend_limit", lovelace: (8n * ADA).toString() },
    ];
    const choice = {
      signerMemberIds: [ids.alice, ids.bob, ids.eve],
      threshold: 2,
      stake: "self",
      spendRules,
    };
    const createRes = await send("POST", `/api/organizations/${org.id}/accounts`, {
      ...choice,
      name: "Locked",
      wallet: await walletContext(),
    });
    expect(createRes.statusCode, createRes.body).toBe(200);
    const { account: made, transaction } = createRes.json() as CreatedAccount;
    expect(made.settings.spendRules.map((r) => r.kind)).toEqual(["unlock_after", "spend_limit"]);
    const signed = await send("POST", `/api/transactions/${transaction.id}/witnesses`, {
      witness: await aliceWallet.signTx(transaction.unsignedCbor, true),
    });
    expect(signed.statusCode, signed.body).toBe(200);
    await until(
      "the creation with rules to confirm",
      async () =>
        (await send("GET", `/api/transactions/${transaction.id}`)).json() as UnsignedTransaction,
      (t) => t.status === "confirmed" || t.status === "failed",
    );
    account = made;
    await topup(made.address, 25);
    await until(
      "the deposit to the treasury with rules",
      () => chain.utxosAt(made.address),
      (us) => us.length >= 2,
    );

    // 2. Over the limit: refused before anyone approves.
    const over = await send("POST", `/api/accounts/${made.id}/transactions/preview`, {
      kind: "spend",
      request: { recipient: bob.address, unit: "lovelace", quantity: (10n * ADA).toString() },
    });
    expect(over.statusCode, over.body).toBe(422);
    expect(over.json().code).toBe("SPEND_LIMIT_EXCEEDED");

    // 3. Within it, approved by Alice and Bob: the final transaction withdraws zero from both
    // rules, starts at the unlock time, and the chain accepts it.
    const amount = 5n * ADA;
    const before = await treasuryLovelace();
    const proposal = await propose(amount, [ids.alice, ids.bob]);
    const built = await prepare(proposal.id);
    const body = deserializeTx(built.cbor).body();
    const withdrawals = [...(body.withdrawals()?.keys() ?? [])].map(String);
    expect(withdrawals).toEqual(
      expect.arrayContaining([
        ruleScript("unlock_after", chain.networkId).rewardAddress,
        ruleScript("spend_limit", chain.networkId).rewardAddress,
      ]),
    );
    expect(body.validityStartInterval()).toBeDefined();
    const first = await send("POST", `/api/transactions/${proposal.id}/witnesses`, {
      witness: await aliceWallet.signTx(built.cbor, true),
    });
    expect(first.statusCode, first.body).toBe(200);
    const bobCookie = await link(ids.bob, () => signInCardano(app, bob), bob.keyHash);
    const second = await send(
      "POST",
      `/api/transactions/${proposal.id}/witnesses`,
      { witness: await bobWallet.signTx(built.cbor, true) },
      bobCookie,
    );
    expect(second.statusCode, second.body).toBe(200);
    await confirmed(proposal.id, before - amount);
  });
});
