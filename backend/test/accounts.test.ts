// Treasuries and the transaction pipeline, through the API: previewing and creating a
// treasury, signing its creation, submitting it and following it to confirmed. The chain is
// the fake one of `helpers/chain.ts`: the real builder (the account script is evaluated), a
// stub that records submissions, and a `confirmed` set the tests fill.
import type {
  AccountBalance,
  AccountPreview,
  CreatedAccount,
  OrganizationSummary,
  TreasuryAccount,
} from "@khoom/model";
import { cardanoTestWallet, SETTINGS_TOKEN_NAME } from "@khoom/off-chain";
import { DEFAULT_PROTOCOL_PARAMETERS, output } from "@meshsdk/core";
import { deserializeTx } from "@meshsdk/core-cst";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { beforeAll, describe, expect, it } from "vitest";
import { build } from "../src/chain/builder.ts";
import {
  accountMembers,
  accounts,
  members,
  transactionSignatures,
  transactions,
  userWallets,
} from "../src/db/schema.ts";
import { testApp } from "./helpers/app.ts";
import {
  type CardanoTestWallet,
  ethKey,
  ethPublicKeyOf,
  MNEMONIC_A,
  MNEMONIC_B,
  signInCardano,
  signInEthereum,
} from "./helpers/auth.ts";
import { type FakeChain, fakeChain, testWallet } from "./helpers/chain.ts";

const OUTSIDER = ethKey("44");
const ETH_SIGNER = ethPublicKeyOf(ethKey("55"));

let alice: CardanoTestWallet;
let bob: CardanoTestWallet;
beforeAll(async () => {
  alice = await cardanoTestWallet(MNEMONIC_A);
  bob = await cardanoTestWallet(MNEMONIC_B);
});

type Method = "GET" | "POST" | "PATCH";
const send = (
  app: FastifyInstance,
  method: Method,
  url: string,
  cookie?: string,
  payload?: object,
) => app.inject({ method, url, payload, headers: cookie ? { cookie } : undefined });

/**
 * An organization whose admin is Alice (Cardano), with Bob (a Cardano signer, not an admin), an
 * Ethereum signer who has not signed in, and an employee who does not sign.
 */
async function setup(chain: FakeChain | null = fakeChain()) {
  const harness = await testApp(chain ? { chain } : {});
  const { app, db } = harness;
  const aliceCookie = await signInCardano(app, alice);
  const bobCookie = await signInCardano(app, bob);
  const created = await send(app, "POST", "/api/organizations", aliceCookie, {
    name: "Acme",
    displayName: "Alice",
    signerWallet: { chain: "cardano", key: alice.keyHash },
  });
  expect(created.statusCode).toBe(200);
  const org = created.json() as OrganizationSummary;
  const [bobWallet] = await db.select().from(userWallets).where(eq(userWallets.key, bob.keyHash));
  const [aliceMember] = await db.select().from(members).where(eq(members.organizationId, org.id));
  const inserted = await db
    .insert(members)
    .values([
      {
        organizationId: org.id,
        userId: bobWallet?.userId ?? null,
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
      {
        organizationId: org.id,
        displayName: "Pat",
        isEmployee: true,
        payoutAddress: alice.enterpriseAddress,
      },
    ])
    .returning();
  const [bobMember, eveMember, patMember] = inserted;
  if (!aliceMember || !bobMember || !eveMember || !patMember) throw new Error("no members");
  return {
    harness,
    app,
    db,
    chain,
    org,
    aliceCookie,
    bobCookie,
    ids: { alice: aliceMember.id, bob: bobMember.id, eve: eveMember.id, pat: patMember.id },
  };
}

type Setup = Awaited<ReturnType<typeof setup>>;

const previewBody = (s: Setup, over: object = {}) => ({
  signerMemberIds: [s.ids.eve, s.ids.bob, s.ids.alice],
  threshold: 2,
  stake: "self",
  ...over,
});

async function create(s: Setup, wallet?: Awaited<ReturnType<typeof testWallet>>) {
  const w = wallet ?? (await testWallet());
  const res = await send(s.app, "POST", `/api/organizations/${s.org.id}/accounts`, s.aliceCookie, {
    ...previewBody(s),
    name: "Operations",
    wallet: w.context,
  });
  return { res, wallet: w };
}

async function created(s: Setup) {
  const { res, wallet } = await create(s);
  expect(res.statusCode, res.body).toBe(200);
  return { ...(res.json() as CreatedAccount), wallet };
}

describe("treasury preview", () => {
  it("orders the signers as on chain and states the cost, storing nothing", async () => {
    const s = await setup();
    await using _ = s.harness;
    const res = await send(
      s.app,
      "POST",
      `/api/organizations/${s.org.id}/accounts/preview`,
      s.aliceCookie,
      previewBody(s),
    );
    expect(res.statusCode, res.body).toBe(200);
    const preview = res.json() as AccountPreview;
    // Cardano keys first, by key hex; then the Ethereum key.
    const cardano = [
      { id: s.ids.alice, key: alice.keyHash },
      { id: s.ids.bob, key: bob.keyHash },
    ].sort((a, b) => (a.key < b.key ? -1 : 1));
    expect(preview.signers.map((x) => x.memberId)).toEqual([
      ...cardano.map((c) => c.id),
      s.ids.eve,
    ]);
    expect(preview.signers.map((x) => x.index)).toEqual([0, 1, 2]);
    expect(preview.threshold).toBe(2);
    const deposit = BigInt(DEFAULT_PROTOCOL_PARAMETERS.keyDeposit);
    // Three signers, sized as if there were five: a little over the 2 ADA floor.
    expect(preview.cost.settingsOutput).toBe("2100000");
    expect(preview.cost.stakeDeposit).toBe(deposit.toString());
    expect(BigInt(preview.cost.total)).toBe(
      2_100_000n + deposit + BigInt(preview.cost.estimatedFee) + BigInt(preview.cost.collateral),
    );
    expect(await s.db.select().from(accounts)).toEqual([]);
  });

  it.each([
    ["THRESHOLD_OUT_OF_RANGE", (s: Setup) => previewBody(s, { threshold: 4 })],
    [
      "NO_CARDANO_SIGNER",
      (s: Setup) => previewBody(s, { signerMemberIds: [s.ids.eve], threshold: 1 }),
    ],
    [
      "CREATOR_NOT_A_SIGNER",
      (s: Setup) => previewBody(s, { signerMemberIds: [s.ids.bob, s.ids.eve] }),
    ],
    [
      "DUPLICATE_SIGNER_KEY",
      (s: Setup) => previewBody(s, { signerMemberIds: [s.ids.alice, s.ids.alice] }),
    ],
    ["UNKNOWN_SIGNER", (s: Setup) => previewBody(s, { signerMemberIds: [s.ids.alice, s.ids.pat] })],
  ])("refuses with %s", async (code, body) => {
    const s = await setup();
    await using _ = s.harness;
    const res = await send(
      s.app,
      "POST",
      `/api/organizations/${s.org.id}/accounts/preview`,
      s.aliceCookie,
      body(s),
    );
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe(code);
  });

  it("is for admins only, and needs the chain", async () => {
    const s = await setup(null);
    await using _ = s.harness;
    const url = `/api/organizations/${s.org.id}/accounts/preview`;
    const asBob = await send(s.app, "POST", url, s.bobCookie, previewBody(s));
    expect(asBob.statusCode).toBe(403);
    expect(asBob.json().code).toBe("NOT_AN_ADMIN");
    const noChain = await send(s.app, "POST", url, s.aliceCookie, previewBody(s));
    expect(noChain.statusCode).toBe(503);
    expect(noChain.json().code).toBe("CHAIN_NOT_CONFIGURED");
  });
});

describe("treasury creation", () => {
  it("stores the treasury, its signers and the unsigned transaction, and gives the address", async () => {
    const s = await setup();
    await using _ = s.harness;
    const preview = (
      await send(
        s.app,
        "POST",
        `/api/organizations/${s.org.id}/accounts/preview`,
        s.aliceCookie,
        previewBody(s),
      )
    ).json() as AccountPreview;
    const { account, transaction } = await created(s);
    // The lovelace locked with the settings NFT is the figure the preview showed.
    const body = deserializeTx(transaction.unsignedCbor).body();
    const settingsOut = body.outputs()[0];
    expect(settingsOut?.amount().coin().toString()).toBe(preview.cost.settingsOutput);
    expect(settingsOut?.amount().multiasset()?.size).toBe(1);
    expect(account.settings.signers).toEqual(preview.signers);

    expect(account.status).toBe("creating");
    expect(account.name).toBe("Operations");
    expect(account.address).toMatch(/^addr_test1/);
    expect(account.network).toBe("preprod");
    expect(account.settings.threshold).toBe(2);
    expect(account.settings.signers).toHaveLength(3);
    expect(account.txHash).toBe(transaction.txHash);
    expect(account.creationTransactionId).toBe(transaction.id);

    expect(transaction.kind).toBe("account_create");
    expect(transaction.status).toBe("awaiting_signatures");
    expect(transaction.requiredCardanoSigners).toEqual([alice.keyHash]);
    expect(transaction.threshold).toBe(1);
    expect(transaction.collected).toBe(0);
    expect(transaction.unsignedCbor.length).toBeGreaterThan(100);

    const [row] = await s.db.select().from(accounts).where(eq(accounts.id, account.id));
    expect(row?.scriptHash).toBe(account.scriptHash);
    expect(row?.parameters).toEqual({ seed: { txHash: "aa".repeat(32), outputIndex: 0 } });
    const signers = await s.db
      .select()
      .from(accountMembers)
      .where(eq(accountMembers.accountId, account.id));
    expect(
      signers.map((m) => [m.memberId, m.signerIndex]).sort((a, b) => Number(a[1]) - Number(b[1])),
    ).toEqual(account.settings.signers.map((x) => [x.memberId, x.index]));

    const list = await send(s.app, "GET", `/api/organizations/${s.org.id}/accounts`, s.aliceCookie);
    expect((list.json() as TreasuryAccount[]).map((a) => a.id)).toEqual([account.id]);
    const one = await send(s.app, "GET", `/api/accounts/${account.id}`, s.aliceCookie);
    expect(one.json()).toEqual(account);
  });

  it("refuses a wallet too thin to pay for it, or with one UTxO", async () => {
    const s = await setup();
    await using _ = s.harness;
    const rich = await testWallet();
    const one = {
      ...rich,
      context: { ...rich.context, utxos: rich.context.utxos.slice(0, 1), collateral: [] },
    };
    const single = await create(s, one);
    expect(single.res.statusCode).toBe(422);
    expect(single.res.json().code).toBe("WALLET_TOO_POOR");
    const poor = await testWallet(1_000_000n);
    const small = {
      ...poor,
      context: {
        ...poor.context,
        utxos: [
          poor.utxo("aa".repeat(32), 0, 1_000_000n),
          poor.utxo("ab".repeat(32), 1, 5_000_000n),
        ],
        collateral: [poor.utxo("ab".repeat(32), 1, 5_000_000n)],
      },
    };
    const thin = await create(s, small);
    expect(thin.res.statusCode).toBe(422);
    expect(thin.res.json().code).toBe("WALLET_TOO_POOR");
    expect(thin.res.json().message).toMatch(/ADA/);
    expect(await s.db.select().from(accounts)).toEqual([]);
  });

  it("refuses a wallet whose only UTxOs are its collateral", async () => {
    const s = await setup();
    await using _ = s.harness;
    const w = await testWallet();
    const all = { ...w, context: { ...w.context, collateral: w.context.utxos } };
    const { res } = await create(s, all);
    expect(res.statusCode).toBe(422);
    expect(res.json().code).toBe("NO_SEED_UTXO");
  });

  it("refuses a wallet that is not the creator's signing wallet", async () => {
    const s = await setup();
    await using _ = s.harness;
    const { res } = await create(s, await testWallet(50_000_000n, MNEMONIC_B));
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe("CREATOR_NOT_A_SIGNER");
  });

  it("starting again from the same wallet takes over the unsigned treasury", async () => {
    const s = await setup();
    await using _ = s.harness;
    const first = await created(s);
    const second = await created(s);
    expect(second.account.id).toBe(first.account.id);
    expect(second.account.address).toBe(first.account.address);
    expect(second.transaction.id).not.toBe(first.transaction.id);
    expect(second.account.creationTransactionId).toBe(second.transaction.id);
    const old = await send(
      s.app,
      "GET",
      `/api/transactions/${first.transaction.id}`,
      s.aliceCookie,
    );
    expect(old.json().status).toBe("expired");
    const late = await send(
      s.app,
      "POST",
      `/api/transactions/${first.transaction.id}/witnesses`,
      s.aliceCookie,
      { witness: await first.wallet.signTx(first.transaction.unsignedCbor) },
    );
    expect(late.statusCode).toBe(409);
    expect(late.json().code).toBe("TRANSACTION_CLOSED");
  });
});

describe("transaction pipeline", () => {
  it("takes the creator's witness, submits, and confirms on a later read", async () => {
    const s = await setup();
    await using _ = s.harness;
    const chain = s.chain as FakeChain;
    const { account, transaction, wallet } = await created(s);
    const url = `/api/transactions/${transaction.id}`;
    const witness = await wallet.signTx(transaction.unsignedCbor);

    // Bob is a signer of the treasury, not of its creation.
    const fromBob = await send(s.app, "POST", `${url}/witnesses`, s.bobCookie, { witness });
    expect(fromBob.statusCode).toBe(403);
    expect(fromBob.json().code).toBe("WITNESS_NOT_A_SIGNER");

    const signed = await send(s.app, "POST", `${url}/witnesses`, s.aliceCookie, { witness });
    expect(signed.statusCode, signed.body).toBe(200);
    expect(signed.json()).toMatchObject({
      status: "submitted",
      collected: 1,
      txHash: transaction.txHash,
    });
    expect(chain.submitted).toHaveLength(1);
    const [row] = await s.db.select().from(transactions).where(eq(transactions.id, transaction.id));
    expect(row?.submittedAt).not.toBeNull();
    expect(row?.submittedBy).not.toBeNull();

    // Not on chain yet: still submitted, the treasury still being created.
    const pending = await send(s.app, "GET", url, s.aliceCookie);
    expect(pending.json().status).toBe("submitted");
    expect(
      (await send(s.app, "GET", `/api/accounts/${account.id}`, s.aliceCookie)).json().status,
    ).toBe("creating");

    chain.confirmed.add(transaction.txHash as string);
    const done = await send(s.app, "GET", url, s.aliceCookie);
    expect(done.json().status).toBe("confirmed");
    const active = (await send(s.app, "GET", `/api/accounts/${account.id}`, s.aliceCookie)).json();
    expect(active.status).toBe("active");
    expect(active.settings).toEqual(account.settings);
    const [confirmedRow] = await s.db
      .select()
      .from(transactions)
      .where(eq(transactions.id, transaction.id));
    expect(confirmedRow?.confirmedAt).not.toBeNull();

    const again = await send(s.app, "POST", `${url}/witnesses`, s.aliceCookie, { witness });
    expect(again.statusCode).toBe(409);
    expect(again.json().code).toBe("TRANSACTION_CLOSED");
  });

  it("refuses a witness set of another transaction", async () => {
    const s = await setup();
    await using _ = s.harness;
    const chain = s.chain as FakeChain;
    const { transaction, wallet } = await created(s);
    const other = await build(
      chain,
      [output({ address: wallet.changeAddress, value: { lovelace: 3_000_000n } })],
      wallet.context,
    );
    const res = await send(
      s.app,
      "POST",
      `/api/transactions/${transaction.id}/witnesses`,
      s.aliceCookie,
      { witness: await wallet.signTx(other.unsignedCbor) },
    );
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe("INVALID_WITNESS");
    expect(await s.db.select().from(transactionSignatures)).toEqual([]);
    const read = await send(s.app, "GET", `/api/transactions/${transaction.id}`, s.aliceCookie);
    expect(read.json()).toMatchObject({ status: "awaiting_signatures", collected: 0 });
  });

  it("marks the transaction and the treasury failed when the submit fails, keeping the witness", async () => {
    const s = await setup();
    await using _ = s.harness;
    const chain = s.chain as FakeChain;
    const { account, transaction, wallet } = await created(s);
    chain.failSubmit.next = true;
    const res = await send(
      s.app,
      "POST",
      `/api/transactions/${transaction.id}/witnesses`,
      s.aliceCookie,
      { witness: await wallet.signTx(transaction.unsignedCbor) },
    );
    expect(res.statusCode).toBe(503);
    expect(res.json().code).toBe("CHAIN_UNAVAILABLE");
    const read = (
      await send(s.app, "GET", `/api/transactions/${transaction.id}`, s.aliceCookie)
    ).json();
    expect(read).toMatchObject({ status: "failed", collected: 1 });
    const [row] = await s.db.select().from(transactions).where(eq(transactions.id, transaction.id));
    expect(row?.error).toMatch(/could not be reached/);
    const acc = (await send(s.app, "GET", `/api/accounts/${account.id}`, s.aliceCookie)).json();
    expect(acc.status).toBe("failed");
  });

  it("hides a transaction from someone outside the organization", async () => {
    const s = await setup();
    await using _ = s.harness;
    const { transaction, account } = await created(s);
    const outsider = await signInEthereum(s.app, OUTSIDER);
    const tx = await send(s.app, "GET", `/api/transactions/${transaction.id}`, outsider);
    expect(tx.statusCode).toBe(404);
    expect(tx.json().code).toBe("TRANSACTION_NOT_FOUND");
    const acc = await send(s.app, "GET", `/api/accounts/${account.id}`, outsider);
    expect(acc.statusCode).toBe(404);
    expect(acc.json().code).toBe("ACCOUNT_NOT_FOUND");
  });
});

describe("treasury balance and name", () => {
  it("sums the UTxOs at the address, marks the settings one, and serves it again for a while", async () => {
    const s = await setup();
    await using _ = s.harness;
    const chain = s.chain as FakeChain;
    const { account } = await created(s);
    const nft = account.scriptHash + SETTINGS_TOKEN_NAME;
    let reads = 0;
    chain.utxosAt = async (address) => {
      reads += 1;
      expect(address).toBe(account.address);
      return [
        {
          input: { txHash: "cd".repeat(32), outputIndex: 0 },
          output: {
            address,
            amount: [
              { unit: "lovelace", quantity: "2000000" },
              { unit: nft, quantity: "1" },
            ],
          },
        },
        {
          input: { txHash: "ef".repeat(32), outputIndex: 1 },
          output: { address, amount: [{ unit: "lovelace", quantity: "10000000" }] },
        },
      ];
    };
    const url = `/api/accounts/${account.id}/balance`;
    const res = await send(s.app, "GET", url, s.aliceCookie);
    expect(res.statusCode, res.body).toBe(200);
    const balance = res.json() as AccountBalance;
    expect(balance.assets).toEqual([
      { unit: "lovelace", quantity: "12000000" },
      { unit: nft, quantity: "1" },
    ]);
    expect(balance.utxoCount).toBe(2);
    expect(balance.utxos.map((u) => [u.outputIndex, u.lovelace, u.holdsSettings])).toEqual([
      [0, "2000000", true],
      [1, "10000000", false],
    ]);
    await send(s.app, "GET", url, s.aliceCookie);
    expect(reads).toBe(1);
  });

  it("lets an admin rename a treasury, and nobody else", async () => {
    const s = await setup();
    await using _ = s.harness;
    const { account } = await created(s);
    const url = `/api/accounts/${account.id}`;
    const renamed = await send(s.app, "PATCH", url, s.aliceCookie, { name: "Payroll" });
    expect(renamed.statusCode).toBe(200);
    expect(renamed.json().name).toBe("Payroll");
    const outsider = await signInEthereum(s.app, OUTSIDER);
    const refused = await send(s.app, "PATCH", url, outsider, { name: "Mine" });
    expect(refused.statusCode).toBe(404);
  });
});
