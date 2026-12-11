// The treasury walk-through on a local Yaci DevKit devnet, through the API: an admin previews
// and creates a 2-of-3 treasury (two Cardano signers, one Ethereum), signs the creation with
// `signTx(cbor, true)` as the dApp does, follows it to `confirmed`, sees the treasury `active`,
// and sees a plain payment from an unrelated wallet (the devnet faucet) in its balance. Then
// the treasury pays: Alice proposes an ADA payment to Bob approved by {Alice, Eve (Ethereum)},
// Eve approves the digest with her Ethereum wallet, Alice prepares the final transaction with
// her wallet and signs it, and the backend submits it and follows it to `confirmed`. A second
// payment is approved by two Cardano signers, Alice and Bob. Next, a treasury created with spend
// rules (`unlock_after` in the past, `spend_limit`) refuses a payment over its limit and pays
// one within it, its final transaction running both rule scripts. Last, payroll: the first
// treasury funds two months of salaries for two employees, approved by Alice and Eve; each
// employee claims this month's salary from their own wallet, one while the other's claim holds
// the payroll UTxO, and the backend refuses a second claim and a claim before payday. Then a
// reward drop: the same treasury pays a CSV of two addresses in two monthly unlocks, and a
// recipient who is no member of the organization claims the first from their wallet.
//
// The chain is the real one the server would create from the environment, pointed at the
// devnet. Runs only when INDEXER_URL and YACI_ADMIN_URL are set (`just test-integration` sets
// them; so does `just -f devnet/Justfile dev`, in the root .env); otherwise it is skipped.
import { randomBytes } from "node:crypto";
import type {
  AccountBalance,
  AccountPreview,
  ApiError,
  CreatedAccount,
  MyClaim,
  OrganizationSummary,
  PayrollFundingSummary,
  RewardFundingSummary,
  TransactionDetail,
  TransactionPreview,
  TreasuryAccount,
  UnsignedTransaction,
} from "@khoom/model";
import {
  ethereumWalletSign,
  payrollScript,
  registerScriptStake,
  ruleScript,
  toBech32,
} from "@khoom/off-chain";
import { collateral, mint, output, type TxPart } from "@meshsdk/core";
import { deserializeTx } from "@meshsdk/core-cst";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Chain, createChain } from "../src/chain/provider.ts";
import { members, payrolls, rewardDrops, userWallets } from "../src/db/schema.ts";
import { testApp } from "./helpers/app.ts";
import { ethKey, ethPublicKeyOf, signInCardano, signInEthereum } from "./helpers/auth.ts";
import {
  ADA,
  devnetEnabled as enabled,
  devnetEnv as env,
  type FreshWallet,
  topup as faucetTopup,
  freshWallet,
  fundAddress,
  lovelaceOf,
  quantityOf,
  until,
  walletContextOf,
} from "./helpers/devnet.ts";

const CHAIN_TIMEOUT = 300_000;
const EVE_KEY = ethKey("55");
const ETH_SIGNER = ethPublicKeyOf(EVE_KEY);
/** Where the Khoom fee of payroll runs goes: an address nobody else pays. */
const FEE_ADDRESS = toBech32(
  { payment: { type: "key", hash: randomBytes(28).toString("hex") }, stake: null },
  0,
);

describe.skipIf(!enabled)("treasury walk-through (Yaci devnet)", { timeout: CHAIN_TIMEOUT }, () => {
  let chain: Chain;
  let harness: Awaited<ReturnType<typeof testApp>>;
  let app: FastifyInstance;
  /** Alice's keys and her wallet as the browser has it, answering `signTx`. */
  let alice: FreshWallet;
  let bob: FreshWallet;
  let cookie: string;
  /** The treasury the payments spend from: the first test's, then the one with spend rules. */
  let account: TreasuryAccount | undefined;
  /** The first test's 2-of-3 treasury, which also funds the payroll run. */
  let operations: TreasuryAccount | undefined;
  let org: OrganizationSummary;
  let ids: { alice: string; bob: string; eve: string };

  const send = (method: "GET" | "POST", url: string, payload?: object, as = cookie) =>
    app.inject({ method, url, payload, headers: { cookie: as } });
  const topup = (address: string, ada: number) => faucetTopup(chain, address, ada);

  beforeAll(async () => {
    chain = await createChain({
      CARDANO_NETWORK: "preprod",
      DEMETER_API_KEY: "",
      INDEXER_URL: env.INDEXER_URL ?? "",
      YACI_ADMIN_URL: env.YACI_ADMIN_URL ?? "",
    });
    harness = await testApp({
      chain,
      fee: { address: FEE_ADDRESS, adaUsd: "0.50", usdTokens: {} },
    });
    app = harness.app;

    // Fresh keys every run, so a persistent devnet carries nothing over from the last one.
    alice = await freshWallet();
    bob = await freshWallet();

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

  /** What Alice's wallet sends: the change address, the UTxOs and the collateral. */
  const walletContext = () => walletContextOf(chain, alice.address);

  it("creates a 2-of-3 treasury, confirms it, and shows a deposit in its balance", async () => {
    const choice = {
      signerMemberIds: [ids.alice, ids.bob, ids.eve],
      threshold: 2,
      stake: "self",
    };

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
    operations = made;
    expect(made.status).toBe("creating");
    expect(transaction.requiredCardanoSigners).toEqual([alice.keyHash]);
    const body = deserializeTx(transaction.unsignedCbor).body();
    expect(body.outputs()[0]?.amount().coin().toString()).toBe(preview.cost.settingsOutput);
    const registrations = (body.certs()?.values() ?? [])
      .map((c) => c.asRegistrationCert()?.stakeCredential())
      .filter((c) => c !== undefined);
    expect(registrations.map((c) => c.hash)).toEqual([made.scriptHash]);

    // 3. Alice signs it in her wallet; with her witness it is complete and goes out.
    const witness = await alice.signTx(transaction.unsignedCbor);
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
    const witness = await alice.signTx(built.cbor);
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
      witness: await alice.signTx(built.cbor),
    });
    expect(first.statusCode, first.body).toBe(200);
    expect((first.json() as TransactionDetail).status).toBe("awaiting_signatures");

    const bobCookie = await link(ids.bob, () => signInCardano(app, bob), bob.keyHash);
    const second = await send(
      "POST",
      `/api/transactions/${proposal.id}/witnesses`,
      { witness: await bob.signTx(built.cbor) },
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

  it("sends an asset bundle with open participation and final Cardano signatures", async () => {
    if (!account) throw new Error("the treasury was not created");
    const aliceSends = async (parts: TxPart[]) => {
      const ctx = await walletContext();
      const tx = await chain.builder.build(
        [...parts, ...ctx.collateral.map((utxo) => collateral({ utxo }))],
        { payer: { changeAddress: ctx.changeAddress, utxos: ctx.utxos } },
      );
      await tx.addWitnesses(await alice.signTx(tx.tx));
      await tx.submit();
      await until(
        "the token deposit transaction",
        () => chain.confirm(tx.txHash, alice.address),
        (landed) => landed,
      );
      return tx;
    };
    const names = ["424e444c41", "424e444c42"];
    const minted = await aliceSends([
      mint.native({
        script: { type: "sig", keyHash: alice.keyHash },
        assets: { [names[0]!]: 100n, [names[1]!]: 100n },
      }),
    ]);
    const policy = Object.keys(minted.prototype.body.mint ?? {})[0];
    if (!policy) throw new Error("no token policy minted");
    const units = names.map((name) => policy + name);
    await aliceSends([
      output({
        address: account.address,
        value: { lovelace: 3n * ADA, [units[0]!]: 100n, [units[1]!]: 100n },
      }),
    ]);
    await until(
      "the treasury tokens",
      () => chain.utxosAt(account!.address),
      (us) => quantityOf(us, units[0]!) === 100n && quantityOf(us, units[1]!) === 100n,
    );
    const before = await treasuryLovelace();
    const body = {
      kind: "spend",
      approvalMode: "open",
      request: {
        recipient: bob.address,
        assets: [
          { unit: "lovelace", quantity: "2000000" },
          { unit: units[0]!, quantity: "10" },
          { unit: units[1]!, quantity: "20" },
        ],
      },
    };
    const reviewed = await send("POST", `/api/accounts/${account.id}/transactions/preview`, body);
    expect(reviewed.statusCode, reviewed.body).toBe(200);
    const created = await send("POST", `/api/accounts/${account.id}/transactions`, {
      ...body,
      previewHash: reviewed.json().previewHash,
    });
    expect(created.statusCode, created.body).toBe(200);
    const proposal = created.json() as TransactionDetail;
    const bobCookie = await link(ids.bob, () => signInCardano(app, bob), bob.keyHash);
    const joined = await send(
      "POST",
      `/api/transactions/${proposal.id}/participations`,
      { proof: { chain: "cardano", ...(await bob.signData(proposal.participationMessage!)) } },
      bobCookie,
    );
    expect(joined.statusCode, joined.body).toBe(200);
    expect(joined.json().approvals.collected).toBe(0);
    const built = await prepare(proposal.id);
    const first = await send("POST", `/api/transactions/${proposal.id}/witnesses`, {
      witness: await alice.signTx(built.cbor),
    });
    expect(first.json().status).toBe("awaiting_signatures");
    const last = await send(
      "POST",
      `/api/transactions/${proposal.id}/witnesses`,
      { witness: await bob.signTx(built.cbor) },
      bobCookie,
    );
    expect(last.statusCode, last.body).toBe(200);
    expect(last.json().status).toBe("submitted");
    await confirmed(proposal.id, before - 2n * ADA);
    await until(
      "the recipient bundle",
      () => chain.utxosAt(bob.address),
      (us) => quantityOf(us, units[0]!) === 10n && quantityOf(us, units[1]!) === 20n,
    );
    const remaining = await chain.utxosAt(account.address);
    expect(quantityOf(remaining, units[0]!)).toBe(90n);
    expect(quantityOf(remaining, units[1]!)).toBe(80n);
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
    await built.addWitnesses(await alice.signTx(built.tx));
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
      witness: await alice.signTx(transaction.unsignedCbor),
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
      witness: await alice.signTx(built.cbor),
    });
    expect(first.statusCode, first.body).toBe(200);
    const bobCookie = await link(ids.bob, () => signInCardano(app, bob), bob.keyHash);
    const second = await send(
      "POST",
      `/api/transactions/${proposal.id}/witnesses`,
      { witness: await bob.signTx(built.cbor) },
      bobCookie,
    );
    expect(second.statusCode, second.body).toBe(200);
    await confirmed(proposal.id, before - amount);
  });

  const claimUrl = (payrollId: string) => `/api/payrolls/${encodeURIComponent(payrollId)}/claims`;

  /** An employee asks for their claim, paying from `payer`'s wallet. */
  const askClaim = async (payrollId: string, payer: FreshWallet, as: string) =>
    send("POST", claimUrl(payrollId), { wallet: await walletContextOf(chain, payer.address) }, as);

  const builtOf = (detail: TransactionDetail) => {
    if (!detail.built) throw new Error(`transaction ${detail.id} was not built`);
    return detail.built;
  };

  /** The claimant signs their claim with the wallet that pays it; it goes out and lands. */
  async function signClaim(detail: TransactionDetail, payer: FreshWallet, as: string) {
    const signed = await send(
      "POST",
      `/api/transactions/${detail.id}/witnesses`,
      { witness: await payer.signTx(builtOf(detail).cbor) },
      as,
    );
    expect(signed.statusCode, signed.body).toBe(200);
    expect((signed.json() as TransactionDetail).status).toBe("submitted");
    const final = await until(
      "the claim to confirm",
      async () =>
        (
          await send("GET", `/api/transactions/${detail.id}`, undefined, as)
        ).json() as TransactionDetail,
      (t) => t.status !== "submitted",
    );
    expect(final.status).toBe("confirmed");
    return final;
  }

  const claimsOf = async (as: string) => {
    const res = await send("GET", "/api/me/claims", undefined, as);
    expect(res.statusCode, res.body).toBe(200);
    return res.json() as MyClaim[];
  };

  it("funds a payroll run, and each employee claims this month's salary from their own wallet", async () => {
    if (!operations) throw new Error("the treasury was not created");
    account = operations;
    const salary = 10n * ADA;
    // Ann pays her claim from one wallet and has her salary paid to another of hers; Ben is paid
    // to the wallet he claims from.
    const ann = await freshWallet();
    const annPayout = await freshWallet();
    const ben = await freshWallet();
    await fundAddress(chain, operations.address, 100);
    await fundAddress(chain, ann.address, 20);
    await fundAddress(chain, ben.address, 20);
    const employee = (displayName: string, payoutAddress: string) => ({
      organizationId: org.id,
      displayName,
      isEmployee: true,
      payoutAddress,
      salaryUnit: "lovelace",
      salaryQuantity: salary.toString(),
    });
    const [annMember, benMember] = await harness.db
      .insert(members)
      .values([employee("Ann", annPayout.address), employee("Ben", ben.address)])
      .returning();
    if (!annMember || !benMember) throw new Error("no employees");

    // 1. Alice proposes two months from today for both, approved by her and Eve.
    const today = new Date().toISOString().slice(0, 10);
    const request = {
      unit: "lovelace",
      firstPayday: today,
      months: 2,
      memberIds: [annMember.id, benMember.id],
      label: "Salaries",
    };
    const approvers = [ids.alice, ids.eve];
    const previewRes = await send("POST", `/api/accounts/${operations.id}/transactions/preview`, {
      kind: "payroll_funding",
      request,
      approverMemberIds: approvers,
    });
    expect(previewRes.statusCode, previewRes.body).toBe(200);
    const reviewed = previewRes.json() as TransactionPreview;
    const summary = reviewed.summary as PayrollFundingSummary;
    expect(summary.paydays[0]).toBe(today);
    expect(summary.runTotal).toBe((4n * salary).toString());
    // 2 months × (2 + 0.2 × 2) USD at 0.50 USD per ADA.
    expect(summary.fee?.amount).toBe(9_600_000n.toString());
    const createRes = await send("POST", `/api/accounts/${operations.id}/transactions`, {
      kind: "payroll_funding",
      request,
      approverMemberIds: approvers,
      previewHash: reviewed.previewHash,
    });
    expect(createRes.statusCode, createRes.body).toBe(200);
    const proposal = createRes.json() as TransactionDetail;
    expect(proposal.phase).toBe("external_approvals");

    // 2. Eve approves the digest; Alice prepares and signs; it lands as one transaction.
    const eveCookie = await link(ids.eve, () => signInEthereum(app, EVE_KEY), ETH_SIGNER);
    const approved = await send(
      "POST",
      `/api/transactions/${proposal.id}/approvals`,
      { signature: ethereumWalletSign(EVE_KEY, proposal.approvalMessage as string) },
      eveCookie,
    );
    expect(approved.statusCode, approved.body).toBe(200);
    const before = await treasuryLovelace();
    const built = await prepare(proposal.id);
    const signed = await send("POST", `/api/transactions/${proposal.id}/witnesses`, {
      witness: await alice.signTx(built.cbor),
    });
    expect(signed.statusCode, signed.body).toBe(200);
    const debit = BigInt(summary.treasuryDebit.find((a) => a.unit === "lovelace")?.quantity ?? "0");
    const funding = await confirmed(proposal.id, before - debit);
    const thisMonth = `${funding.txHash}#0`;
    const nextMonth = `${funding.txHash}#1`;

    // Two payroll UTxOs at the payroll address, each the month's salaries and its deposit, and
    // the fee at Khoom's address.
    const rows = await harness.db.select().from(payrolls);
    expect(rows.map((r) => r.id).sort()).toEqual([thisMonth, nextMonth]);
    const payrollAddress = rows[0]?.address ?? "";
    expect(payrollAddress).toBe(
      toBech32(
        {
          payment: { type: "script", hash: payrollScript().hash },
          stake: { type: "script", hash: operations.scriptHash },
        },
        chain.networkId,
      ),
    );
    const atPayroll = await until(
      "the payroll UTxOs",
      () => chain.utxosAt(payrollAddress),
      (us) => us.filter((u) => u.input.txHash === funding.txHash).length === 2,
    );
    for (const u of atPayroll.filter((x) => x.input.txHash === funding.txHash)) {
      expect(lovelaceOf([u])).toBe(2n * salary + BigInt(summary.depositPerPayroll));
    }
    expect(lovelaceOf(await chain.utxosAt(FEE_ADDRESS))).toBe(9_600_000n);

    // 3. Ann and Ben sign in; this month is claimable, next month upcoming.
    const annCookie = await link(annMember.id, () => signInCardano(app, ann), ann.keyHash);
    const benCookie = await link(benMember.id, () => signInCardano(app, ben), ben.keyHash);
    const states = (claims: MyClaim[]) =>
      Object.fromEntries(claims.map((c) => [c.payrollId, c.state]));
    expect(states(await claimsOf(annCookie))).toEqual({
      [thisMonth]: "claimable",
      [nextMonth]: "upcoming",
    });

    // 4. Ann claims this month, paying from her wallet; until she signs, Ben's claim waits.
    const annRes = await askClaim(thisMonth, ann, annCookie);
    expect(annRes.statusCode, annRes.body).toBe(200);
    const annClaim = annRes.json() as TransactionDetail;
    expect(annClaim).toMatchObject({ kind: "claim", status: "awaiting_signatures" });
    const [payout] = deserializeTx(builtOf(annClaim).cbor).body().outputs();
    expect(payout?.address().toBech32()).toBe(annPayout.address);
    expect(payout?.amount().coin()).toBe(salary);
    const benEarly = await send(
      "POST",
      claimUrl(thisMonth),
      { wallet: await walletContextOf(chain, ben.address) },
      benCookie,
    );
    expect(benEarly.statusCode, benEarly.body).toBe(409);
    const busy = benEarly.json() as ApiError;
    expect(busy.code).toBe("CLAIM_IN_FLIGHT");
    expect(busy.retryAfter).toBe(annClaim.validUntil);
    expect(states(await claimsOf(benCookie))[thisMonth]).toBe("in_flight");

    // 5. Ann signs; the claim lands, her salary is at her payout address, exactly.
    const annDone = await signClaim(annClaim, ann, annCookie);
    const paid = await until(
      "Ann's salary",
      async () => lovelaceOf(await chain.utxosAt(annPayout.address)),
      (n) => n > 0n,
    );
    expect(paid).toBe(salary);
    const annNow = (await claimsOf(annCookie)).find((c) => c.payrollId === thisMonth);
    expect(annNow).toMatchObject({ state: "claimed", txHash: annDone.txHash });

    // 6. Only once, and not before payday.
    const twice = await askClaim(thisMonth, ann, annCookie);
    expect(twice.statusCode).toBe(409);
    expect(twice.json().code).toBe("ALREADY_CLAIMED");
    const early = await askClaim(nextMonth, ann, annCookie);
    expect(early.statusCode).toBe(409);
    expect(early.json().code).toBe("NOT_YET_CLAIMABLE");

    // 7. Ben tries again and claims from the UTxO Ann's claim left at the payroll address. His
    // is the month's last leaf: no payroll output is left, and its deposit comes to his wallet.
    const benBefore = lovelaceOf(await chain.utxosAt(ben.address));
    const benRes = await askClaim(thisMonth, ben, benCookie);
    expect(benRes.statusCode, benRes.body).toBe(200);
    const benClaim = benRes.json() as TransactionDetail;
    const body = deserializeTx(builtOf(benClaim).cbor).body();
    const spent = body
      .inputs()
      .toCore()
      .map((i) => `${i.txId}#${i.index}`);
    expect(spent).toContain(`${annDone.txHash}#1`);
    expect(body.outputs().map((o) => o.address().toBech32())).not.toContain(payrollAddress);
    const benDone = await signClaim(benClaim, ben, benCookie);
    const deposit = BigInt(summary.depositPerPayroll);
    const benAfter = await until(
      "Ben's salary",
      async () => lovelaceOf(await chain.utxosAt(ben.address)),
      (n) => n !== benBefore,
    );
    expect(benAfter).toBe(benBefore + salary + deposit - BigInt(builtOf(benClaim).fee));
    expect((await claimsOf(benCookie)).find((c) => c.payrollId === thisMonth)).toMatchObject({
      state: "claimed",
      txHash: benDone.txHash,
    });
    const [month] = await harness.db.select().from(payrolls).where(eq(payrolls.id, thisMonth));
    expect(month).toMatchObject({ status: "emptied", liveUtxo: null });
    const [later] = await harness.db.select().from(payrolls).where(eq(payrolls.id, nextMonth));
    expect(later).toMatchObject({ status: "open", liveUtxo: nextMonth });
  });

  it("funds a reward drop, and a recipient who is no member claims from their wallet", async () => {
    if (!operations) throw new Error("the treasury was not created");
    account = operations;
    // Dan is no member of Acme: he signs in with the wallet the CSV names. The other recipient
    // is an address nobody here holds.
    const dan = await freshWallet();
    const other = await freshWallet();
    await fundAddress(chain, operations.address, 100);
    await fundAddress(chain, dan.address, 20);

    // 1. Alice proposes the drop, approved by her and Eve: 6 and 4 ADA over two monthly unlocks.
    const today = new Date().toISOString().slice(0, 10);
    const request = {
      unit: "lovelace",
      csv: `address,amount\n${dan.address},6\n${other.address},4\n`,
      schedule: { firstUnlock: today, unlocks: 2, everyMonths: 1 },
      label: "Contributors",
    };
    const approvers = [ids.alice, ids.eve];
    const previewRes = await send("POST", `/api/accounts/${operations.id}/transactions/preview`, {
      kind: "reward_funding",
      request,
      approverMemberIds: approvers,
    });
    expect(previewRes.statusCode, previewRes.body).toBe(200);
    const reviewed = previewRes.json() as TransactionPreview;
    const summary = reviewed.summary as RewardFundingSummary;
    expect(summary.unlocks.map((u) => u.total)).toEqual([
      (5n * ADA).toString(),
      (5n * ADA).toString(),
    ]);
    // USD 20 at 0.50 USD per ADA.
    expect(summary.fee?.amount).toBe((40n * ADA).toString());
    const createRes = await send("POST", `/api/accounts/${operations.id}/transactions`, {
      kind: "reward_funding",
      request,
      approverMemberIds: approvers,
      previewHash: reviewed.previewHash,
    });
    expect(createRes.statusCode, createRes.body).toBe(200);
    const proposal = createRes.json() as TransactionDetail;

    // 2. Eve approves, Alice prepares and signs: one transaction locks both unlocks.
    const eveCookie = await link(ids.eve, () => signInEthereum(app, EVE_KEY), ETH_SIGNER);
    const approved = await send(
      "POST",
      `/api/transactions/${proposal.id}/approvals`,
      { signature: ethereumWalletSign(EVE_KEY, proposal.approvalMessage as string) },
      eveCookie,
    );
    expect(approved.statusCode, approved.body).toBe(200);
    const before = await treasuryLovelace();
    const built = await prepare(proposal.id);
    const signed = await send("POST", `/api/transactions/${proposal.id}/witnesses`, {
      witness: await alice.signTx(built.cbor),
    });
    expect(signed.statusCode, signed.body).toBe(200);
    const debit = BigInt(summary.treasuryDebit.find((a) => a.unit === "lovelace")?.quantity ?? "0");
    const funding = await confirmed(proposal.id, before - debit);
    const [drop] = await harness.db.select().from(rewardDrops);
    expect(drop).toMatchObject({ label: "Contributors", recipientCount: 2 });
    const first = `${funding.txHash}#0`;
    const second = `${funding.txHash}#1`;

    // 3. Dan signs in: the first unlock is claimable, the second upcoming.
    const danCookie = await signInCardano(app, dan);
    const mine = await claimsOf(danCookie);
    expect(mine.map((c) => [c.payrollId, c.source, c.state])).toEqual([
      [second, "reward", "upcoming"],
      [first, "reward", "claimable"],
    ]);

    // 4. He claims the first from his wallet: 3 ADA at his address, exactly.
    const danBefore = lovelaceOf(await chain.utxosAt(dan.address));
    const res = await askClaim(first, dan, danCookie);
    expect(res.statusCode, res.body).toBe(200);
    const claim = res.json() as TransactionDetail;
    const [payout] = deserializeTx(builtOf(claim).cbor).body().outputs();
    expect(payout?.address().toBech32()).toBe(dan.address);
    expect(payout?.amount().coin()).toBe(3n * ADA);
    await signClaim(claim, dan, danCookie);
    const danAfter = await until(
      "Dan's reward",
      async () => lovelaceOf(await chain.utxosAt(dan.address)),
      (n) => n !== danBefore,
    );
    expect(danAfter).toBe(danBefore + 3n * ADA - BigInt(builtOf(claim).fee));
    expect((await claimsOf(danCookie)).find((c) => c.payrollId === first)?.state).toBe("claimed");
  });
});
