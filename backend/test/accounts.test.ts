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
import {
  cardanoTestWallet,
  ruleScript,
  SETTINGS_TOKEN_NAME,
  spendLimitConfig,
  unlockAfterConfig,
} from "@khoom/off-chain";
import { DEFAULT_PROTOCOL_PARAMETERS, output } from "@meshsdk/core";
import { deserializeTx } from "@meshsdk/core-cst";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { beforeAll, describe, expect, it } from "vitest";
import { settingsOfDatum } from "../src/accounts/settings.ts";
import { build } from "../src/chain/builder.ts";
import { accountFor } from "../src/chain/recipes/account-create.ts";
import {
  accountMembers,
  accounts,
  members,
  transactionSignatures,
  transactions,
  userWallets,
} from "../src/db/schema.ts";
import { RESUBMIT_AFTER_MS } from "../src/transactions/service.ts";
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

type Method = "GET" | "POST" | "PATCH" | "DELETE";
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

  it("answers 409 when the same creation is stored twice at once", async () => {
    const s = await setup();
    await using _ = s.harness;
    // What a concurrent first request leaves behind: a row with this seed's address that the
    // seed choice did not see yet.
    const made = accountFor({ txHash: "aa".repeat(32), outputIndex: 0 }, 0);
    await s.db.insert(accounts).values({
      organizationId: s.org.id,
      name: "Operations",
      parameters: {},
      settings: { signers: [], threshold: 1, spendRules: [] },
      scriptHash: made.scriptHash,
      address: made.bech32,
      network: "preprod",
    });
    const { res } = await create(s);
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe("CREATION_IN_PROGRESS");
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

describe("spend rules at creation", () => {
  const UNLOCK_AT = "2027-01-01T00:00:00.000Z";
  const TOKEN = `${"70".repeat(28)}55534443`;
  const rules = [
    { kind: "unlock_after", unlockAt: UNLOCK_AT },
    { kind: "spend_limit", lovelace: "100000000", unit: TOKEN, quantity: "500" },
  ];
  const previewWith = (s: Setup, spendRules: object[]) =>
    send(
      s.app,
      "POST",
      `/api/organizations/${s.org.id}/accounts/preview`,
      s.aliceCookie,
      previewBody(s, { spendRules }),
    );

  it("puts the rules in the settings datum and shows them decoded", async () => {
    const s = await setup();
    await using _ = s.harness;
    const res = await previewWith(s, rules);
    expect(res.statusCode, res.body).toBe(200);
    const preview = res.json() as AccountPreview;
    const expected = [
      { kind: "unlock_after", script: ruleScript("unlock_after", 0).hash, unlockAt: UNLOCK_AT },
      {
        kind: "spend_limit",
        script: ruleScript("spend_limit", 0).hash,
        lovelace: "100000000",
        unit: TOKEN,
        quantity: "500",
      },
    ];
    expect(preview.spendRules).toEqual(expected);

    const w = await testWallet();
    const made = await send(
      s.app,
      "POST",
      `/api/organizations/${s.org.id}/accounts`,
      s.aliceCookie,
      { ...previewBody(s, { spendRules: rules }), name: "Locked", wallet: w.context },
    );
    expect(made.statusCode, made.body).toBe(200);
    const { account, transaction } = made.json() as CreatedAccount;
    expect(account.settings.spendRules).toEqual(expected);
    // The datum the creation writes holds them, configured as the rule scripts read them.
    const out = deserializeTx(transaction.unsignedCbor).body().outputs()[0];
    const datum = settingsOfDatum(out?.datum()?.asInlineData()?.toCbor());
    expect(datum?.spendRules).toEqual([
      {
        script: ruleScript("unlock_after", 0).hash,
        config: unlockAfterConfig(BigInt(Date.parse(UNLOCK_AT))),
      },
      {
        script: ruleScript("spend_limit", 0).hash,
        config: spendLimitConfig({
          lovelace: 100_000_000n,
          policyId: TOKEN.slice(0, 56),
          assetName: TOKEN.slice(56),
          quantity: 500n,
        }),
      },
    ]);
    // A larger datum needs more lovelace with the settings NFT, and the preview says so.
    expect(out?.amount().coin().toString()).toBe(preview.cost.settingsOutput);
  });

  it("refuses rules it cannot set", async () => {
    const s = await setup();
    await using _ = s.harness;
    const codeFor = async (spendRules: object[]) => {
      const res = await previewWith(s, spendRules);
      expect(res.statusCode, res.body).toBeGreaterThanOrEqual(400);
      expect(res.statusCode).toBeLessThan(500);
      return res.json().code as string;
    };
    const unlock = { kind: "unlock_after", unlockAt: UNLOCK_AT };
    expect(await codeFor([unlock, unlock])).toBe("INVALID_SPEND_RULE");
    expect(
      await codeFor([{ kind: "spend_limit", lovelace: "1", unit: "lovelace", quantity: "1" }]),
    ).toBe("INVALID_SPEND_RULE");
    expect(await codeFor([{ kind: "spend_limit", lovelace: "1", unit: TOKEN }])).toBe(
      "INVALID_SPEND_RULE",
    );
    expect(await codeFor([{ kind: "spend_limit", lovelace: "1", quantity: "5" }])).toBe(
      "INVALID_SPEND_RULE",
    );
    expect(await codeFor([{ kind: "spend_limit", lovelace: "-1" }])).toBe("BAD_REQUEST");
    if (!s.chain) throw new Error("no chain");
    s.chain.unregistered.add(ruleScript("unlock_after", 0).rewardAddress);
    expect(await codeFor([unlock])).toBe("SPEND_RULE_NOT_REGISTERED");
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

  /** The creation, signed by Alice, with the submit made to fail as `error` says. */
  async function signedWithFailingSubmit(s: Setup, error?: unknown) {
    const chain = s.chain as FakeChain;
    const made = await created(s);
    chain.failSubmit.next = true;
    chain.failSubmit.error = error;
    const res = await send(
      s.app,
      "POST",
      `/api/transactions/${made.transaction.id}/witnesses`,
      s.aliceCookie,
      { witness: await made.wallet.signTx(made.transaction.unsignedCbor) },
    );
    chain.failSubmit.error = undefined;
    return { ...made, res, chain };
  }
  const readTx = async (s: Setup, id: string) =>
    (await send(s.app, "GET", `/api/transactions/${id}`, s.aliceCookie)).json();
  const readAccount = async (s: Setup, id: string) =>
    (await send(s.app, "GET", `/api/accounts/${id}`, s.aliceCookie)).json();
  const rowOf = async (s: Setup, id: string) =>
    (await s.db.select().from(transactions).where(eq(transactions.id, id)))[0];

  it("keeps the signed transaction when the chain cannot be reached, and sends it on the next read", async () => {
    const s = await setup();
    await using _ = s.harness;
    const { account, transaction, res, chain } = await signedWithFailingSubmit(s);
    expect(res.statusCode).toBe(503);
    expect(res.json().code).toBe("CHAIN_UNAVAILABLE");
    // Nothing is lost and nothing has failed: the witness and the record are kept.
    const row = await rowOf(s, transaction.id);
    expect(row?.status).toBe("awaiting_signatures");
    expect(row?.error).toMatch(/could not be reached/);
    expect(row?.builtRecord).toBeTruthy();
    expect(row?.submittedAt).toBeNull();
    const [stored] = await s.db.select().from(accounts).where(eq(accounts.id, account.id));
    expect(stored?.status).toBe("creating");
    expect(chain.submitted).toHaveLength(0);

    // The next read sends the same bytes.
    expect(await readTx(s, transaction.id)).toMatchObject({ status: "submitted", collected: 1 });
    expect(chain.submitted).toHaveLength(1);
    expect((await rowOf(s, transaction.id))?.error).toBeNull();
    chain.confirmed.add(transaction.txHash as string);
    expect((await readTx(s, transaction.id)).status).toBe("confirmed");
    expect((await readAccount(s, account.id)).status).toBe("active");
  });

  it("confirms a retried transaction whose first submit did go through", async () => {
    const s = await setup();
    await using _ = s.harness;
    const { account, transaction, chain } = await signedWithFailingSubmit(s);
    // The node got it after all: it is on chain before anything was sent again.
    chain.confirmed.add(transaction.txHash as string);
    expect((await readTx(s, transaction.id)).status).toBe("confirmed");
    expect(chain.submitted).toHaveLength(0);
    const row = await rowOf(s, transaction.id);
    expect(row?.submittedAt).not.toBeNull();
    expect(row?.confirmedAt).not.toBeNull();
    expect((await readAccount(s, account.id)).status).toBe("active");
  });

  it("does not let a creation that may have been sent be started again", async () => {
    const s = await setup();
    await using _ = s.harness;
    await signedWithFailingSubmit(s);
    const { res } = await create(s);
    expect(res.statusCode).toBe(422);
    expect(res.json().code).toBe("NO_SEED_UTXO");
  });

  it("follows a creation that may have been sent before refusing to start again", async () => {
    const s = await setup();
    await using _ = s.harness;
    const { account, transaction, chain } = await signedWithFailingSubmit(s);
    // Still off chain: choosing the seed sends the stored bytes again, and refuses.
    const first = await create(s);
    expect(first.res.statusCode).toBe(422);
    expect(first.res.json().code).toBe("NO_SEED_UTXO");
    expect(chain.submitted).toHaveLength(1);
    expect((await rowOf(s, transaction.id))?.status).toBe("submitted");

    // It landed: the next attempt sees it confirmed and the treasury active, and still refuses.
    chain.confirmed.add(transaction.txHash as string);
    const second = await create(s);
    expect(second.res.statusCode).toBe(422);
    expect((await rowOf(s, transaction.id))?.status).toBe("confirmed");
    const [stored] = await s.db.select().from(accounts).where(eq(accounts.id, account.id));
    expect(stored?.status).toBe("active");
  });

  it("sends a creation again and sees it confirm when only the treasury is read", async () => {
    const s = await setup();
    await using _ = s.harness;
    const { account, transaction, chain } = await signedWithFailingSubmit(s);
    // Reading the treasury follows its creation: the stored bytes go out again.
    expect((await readAccount(s, account.id)).status).toBe("creating");
    expect(chain.submitted).toHaveLength(1);
    expect((await rowOf(s, transaction.id))?.status).toBe("submitted");
    chain.confirmed.add(transaction.txHash as string);
    expect((await readAccount(s, account.id)).status).toBe("active");
    expect((await rowOf(s, transaction.id))?.status).toBe("confirmed");
  });

  it("refuses a second witness from the same member while the submit is retried", async () => {
    const s = await setup();
    await using _ = s.harness;
    const { transaction, wallet } = await signedWithFailingSubmit(s);
    const res = await send(
      s.app,
      "POST",
      `/api/transactions/${transaction.id}/witnesses`,
      s.aliceCookie,
      { witness: await wallet.signTx(transaction.unsignedCbor) },
    );
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe("ALREADY_SIGNED");
    expect(await s.db.select().from(transactionSignatures)).toHaveLength(1);
    expect((await rowOf(s, transaction.id))?.status).toBe("awaiting_signatures");
  });

  it("keeps retrying while the chain stays unreachable", async () => {
    const s = await setup();
    await using _ = s.harness;
    const { transaction, chain } = await signedWithFailingSubmit(s);
    chain.failSubmit.next = true;
    expect((await readTx(s, transaction.id)).status).toBe("awaiting_signatures");
    expect((await readTx(s, transaction.id)).status).toBe("submitted");
  });

  it("keeps the signed transaction when the provider refuses our credentials", async () => {
    const s = await setup();
    await using _ = s.harness;
    // A revoked or mistyped provider key: the provider answered, the ledger did not.
    const { account, transaction, res, chain } = await signedWithFailingSubmit(s, {
      status: 403,
      message: "Forbidden",
    });
    expect(res.statusCode).toBe(503);
    expect(res.json().code).toBe("CHAIN_UNAVAILABLE");
    const row = await rowOf(s, transaction.id);
    expect(row?.status).toBe("awaiting_signatures");
    expect(row?.error).toMatch(/credentials/);
    expect(row?.builtRecord).toBeTruthy();
    expect(await s.db.select().from(transactionSignatures)).toHaveLength(1);
    const [stored] = await s.db.select().from(accounts).where(eq(accounts.id, account.id));
    expect(stored?.status).toBe("creating");
    expect(chain.submitted).toHaveLength(0);

    // Once the key is fixed, the next read sends the same bytes.
    expect(await readTx(s, transaction.id)).toMatchObject({ status: "submitted", collected: 1 });
    expect(chain.submitted).toHaveLength(1);
  });

  it("fails the transaction and the treasury when the ledger refuses it", async () => {
    const s = await setup();
    await using _ = s.harness;
    const { account, transaction, res } = await signedWithFailingSubmit(s, {
      status: 400,
      message: "BadInputsUTxO",
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe("TX_REJECTED");
    expect(await readTx(s, transaction.id)).toMatchObject({ status: "failed", collected: 1 });
    expect((await rowOf(s, transaction.id))?.error).toMatch(/refused/);
    expect((await readAccount(s, account.id)).status).toBe("failed");
  });

  it("sends a submitted transaction again once it has been off chain too long", async () => {
    const s = await setup();
    await using _ = s.harness;
    const chain = s.chain as FakeChain;
    const { account, transaction, wallet } = await created(s);
    const url = `/api/transactions/${transaction.id}`;
    await send(s.app, "POST", `${url}/witnesses`, s.aliceCookie, {
      witness: await wallet.signTx(transaction.unsignedCbor),
    });
    expect(chain.submitted).toHaveLength(1);
    // A fresh submission is only looked up.
    expect((await readTx(s, transaction.id)).status).toBe("submitted");
    expect(chain.submitted).toHaveLength(1);

    const age = async () =>
      s.db
        .update(transactions)
        .set({ submittedAt: new Date(Date.now() - RESUBMIT_AFTER_MS - 1_000) })
        .where(eq(transactions.id, transaction.id));
    await age();
    expect((await readTx(s, transaction.id)).status).toBe("submitted");
    expect(chain.submitted).toEqual([chain.submitted[0], chain.submitted[0]]);

    // Refused this time: bytes delivered before may already be in a block, so the refusal is
    // not a failure. It stays submitted, and is confirmed once the chain shows it.
    await age();
    chain.failSubmit.next = true;
    chain.failSubmit.error = { status: 400, message: "BadInputsUTxO" };
    expect((await readTx(s, transaction.id)).status).toBe("submitted");
    expect(chain.failSubmit.next).toBe(false);
    expect((await readAccount(s, account.id)).status).toBe("creating");
    chain.confirmed.add(transaction.txHash as string);
    expect((await readTx(s, transaction.id)).status).toBe("confirmed");
    expect((await readAccount(s, account.id)).status).toBe("active");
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

describe("deleting an unsigned treasury draft", () => {
  it("removes a draft and superseded unsigned creations, then allows its seed to be used again", async () => {
    const s = await setup();
    await using _ = s.harness;
    const first = await created(s);
    const second = await created(s);
    expect(second.account.id).toBe(first.account.id);
    const res = await send(s.app, "DELETE", `/api/accounts/${first.account.id}`, s.aliceCookie);
    expect(res.statusCode, res.body).toBe(204);
    expect(res.body).toBe("");
    expect(await s.db.select().from(accounts)).toHaveLength(0);
    expect(await s.db.select().from(accountMembers)).toHaveLength(0);
    expect(await s.db.select().from(transactions)).toHaveLength(0);
    expect((s.chain as FakeChain).submitted).toHaveLength(0);
    const list = await send(s.app, "GET", `/api/organizations/${s.org.id}/accounts`, s.aliceCookie);
    expect(list.json()).toEqual([]);
    const next = await created(s);
    expect(next.account.id).not.toBe(first.account.id);
    expect(next.account.address).toBe(first.account.address);
  });

  it("requires an admin, hides drafts from outsiders and requires a session", async () => {
    const s = await setup();
    await using _ = s.harness;
    const { account } = await created(s);
    const url = `/api/accounts/${account.id}`;
    expect((await send(s.app, "DELETE", url)).statusCode).toBe(401);
    expect((await send(s.app, "DELETE", url, s.bobCookie)).statusCode).toBe(403);
    const outsider = await signInEthereum(s.app, OUTSIDER);
    expect((await send(s.app, "DELETE", url, outsider)).statusCode).toBe(404);
    expect(await s.db.select().from(accounts)).toHaveLength(1);
  });

  it.each([false, true])(
    "keeps a signed creation when submission is uncertain: %s",
    async (uncertain) => {
      const s = await setup();
      await using _ = s.harness;
      const { account, transaction, wallet } = await created(s);
      const chain = s.chain as FakeChain;
      chain.failSubmit.next = uncertain;
      const signed = await send(
        s.app,
        "POST",
        `/api/transactions/${transaction.id}/witnesses`,
        s.aliceCookie,
        {
          witness: await wallet.signTx(transaction.unsignedCbor),
        },
      );
      expect(signed.statusCode).toBe(uncertain ? 503 : 200);
      const res = await send(s.app, "DELETE", `/api/accounts/${account.id}`, s.aliceCookie);
      expect(res.statusCode).toBe(409);
      expect(res.json().code).toBe("ACCOUNT_NOT_DELETABLE");
      expect(await s.db.select().from(accounts)).toHaveLength(1);
      expect(await s.db.select().from(transactions)).toHaveLength(1);
      expect(await s.db.select().from(transactionSignatures)).toHaveLength(1);
    },
  );

  it("keeps an active treasury and its transaction history", async () => {
    const s = await setup();
    await using _ = s.harness;
    const { account, transaction, wallet } = await created(s);
    await send(s.app, "POST", `/api/transactions/${transaction.id}/witnesses`, s.aliceCookie, {
      witness: await wallet.signTx(transaction.unsignedCbor),
    });
    (s.chain as FakeChain).confirmed.add(transaction.txHash as string);
    const current = await send(s.app, "GET", `/api/accounts/${account.id}`, s.aliceCookie);
    expect(current.json().status).toBe("active");
    expect(
      (await send(s.app, "DELETE", `/api/accounts/${account.id}`, s.aliceCookie)).statusCode,
    ).toBe(409);
    expect(await s.db.select().from(transactions)).toHaveLength(1);
  });
});
