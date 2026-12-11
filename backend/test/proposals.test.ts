// Treasury proposals through the API: previewing and publishing a payment or a settings change,
// external approvals, preparing the final transaction, Cardano witnesses, submission and
// confirmation, discarding, and the reservations that keep two proposals off the same UTxO.
//
// The treasury is inserted directly as `active`, with a real `smart_account` script hash and
// address, and the fake chain of `helpers/chain.ts` serves its settings UTxO (inline datum,
// settings NFT) and its fund UTxOs. The builder is the real one: the account script runs.
import type {
  AccountBalance,
  OrganizationSummary,
  TransactionDetail,
  TransactionList,
  TransactionPreview,
  TreasuryAccount,
} from "@khoom/model";
import {
  accountSettingsData,
  cardanoTestWallet,
  ethereumWalletSign,
  ruleScript,
  SETTINGS_TOKEN_NAME,
  serialiseHex,
  spendLimitConfig,
  unlockAfterConfig,
} from "@khoom/off-chain";
import { pubKeyAddress, serializeAddressObj, type UTxO } from "@meshsdk/core";
import { deserializeTx } from "@meshsdk/core-cst";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { beforeAll, describe, expect, it } from "vitest";
import {
  orderSigners,
  type StoredRule,
  type StoredSettings,
  type StoredSigner,
  toAccountSettings,
} from "../src/accounts/settings.ts";
import { accountFor } from "../src/chain/recipes/account-create.ts";
import {
  accountMembers,
  accounts,
  approvals,
  members,
  reservedUtxos,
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
import { fakeChain, testWallet } from "./helpers/chain.ts";

/** A third fixed bip39 test vector, for an admin who signs no treasury. */
const MNEMONIC_C =
  "legal winner thank year wave sausage worth useful legal winner thank yellow".split(" ");
const EVE_KEY = ethKey("55");
const FAY_KEY = ethKey("66");
const STRANGER_KEY = ethKey("77");
const OUTSIDER_KEY = ethKey("44");
const ADA = 1_000_000n;

let alice: CardanoTestWallet;
let bob: CardanoTestWallet;
let dan: CardanoTestWallet;
beforeAll(async () => {
  alice = await cardanoTestWallet(MNEMONIC_A);
  bob = await cardanoTestWallet(MNEMONIC_B);
  dan = await cardanoTestWallet(MNEMONIC_C);
});

type Method = "GET" | "POST";
const send = (
  app: FastifyInstance,
  method: Method,
  url: string,
  cookie?: string,
  payload?: object,
) => app.inject({ method, url, payload, headers: cookie ? { cookie } : undefined });

type Who = "alice" | "bob" | "eve" | "fay" | "dan";

/**
 * An organization of five, every one signed in once:
 * - Alice: admin, Cardano signer (her key sorts first among the Cardano keys);
 * - Bob: Cardano signer, not an admin;
 * - Eve: admin, Ethereum signer;
 * - Fay: Ethereum signer, not an admin;
 * - Dan: admin with a Cardano key, signer of no treasury.
 */
async function setup() {
  const chain = fakeChain();
  const harness = await testApp({ chain });
  const { app, db } = harness;
  const cookies = {
    alice: await signInCardano(app, alice),
    bob: await signInCardano(app, bob),
    eve: await signInEthereum(app, EVE_KEY),
    fay: await signInEthereum(app, FAY_KEY),
    dan: await signInCardano(app, dan),
    outsider: await signInEthereum(app, OUTSIDER_KEY),
  };
  const created = await send(app, "POST", "/api/organizations", cookies.alice, {
    name: "Acme",
    displayName: "Alice",
    signerWallet: { chain: "cardano", key: alice.keyHash },
  });
  expect(created.statusCode, created.body).toBe(200);
  const org = created.json() as OrganizationSummary;
  const userOf = async (key: string) => {
    const [row] = await db.select().from(userWallets).where(eq(userWallets.key, key));
    if (!row) throw new Error(`no user for ${key}`);
    return row.userId;
  };
  const [aliceMember] = await db.select().from(members).where(eq(members.organizationId, org.id));
  const keys = {
    alice: alice.keyHash,
    bob: bob.keyHash,
    eve: ethPublicKeyOf(EVE_KEY),
    fay: ethPublicKeyOf(FAY_KEY),
    dan: dan.keyHash,
  };
  const others = await db
    .insert(members)
    .values([
      {
        organizationId: org.id,
        userId: await userOf(keys.bob),
        displayName: "Bob",
        isSigner: true,
        signerType: "cardano",
        signerKey: keys.bob,
      },
      {
        organizationId: org.id,
        userId: await userOf(keys.eve),
        displayName: "Eve",
        isAdmin: true,
        isSigner: true,
        signerType: "ethereum",
        signerKey: keys.eve,
      },
      {
        organizationId: org.id,
        userId: await userOf(keys.fay),
        displayName: "Fay",
        isSigner: true,
        signerType: "ethereum",
        signerKey: keys.fay,
      },
      {
        organizationId: org.id,
        userId: await userOf(keys.dan),
        displayName: "Dan",
        isAdmin: true,
        isSigner: true,
        signerType: "cardano",
        signerKey: keys.dan,
      },
    ])
    .returning();
  const [bobMember, eveMember, fayMember, danMember] = others;
  if (!aliceMember || !bobMember || !eveMember || !fayMember || !danMember) {
    throw new Error("no members");
  }
  const ids = {
    alice: aliceMember.id,
    bob: bobMember.id,
    eve: eveMember.id,
    fay: fayMember.id,
    dan: danMember.id,
  };
  const chainOf: Record<Who, "cardano" | "ethereum"> = {
    alice: "cardano",
    bob: "cardano",
    eve: "ethereum",
    fay: "ethereum",
    dan: "cardano",
  };
  return { harness, app, db, chain, org, cookies, ids, keys, chainOf, seeds: 0 };
}

type Setup = Awaited<ReturnType<typeof setup>>;

const utxo = (
  txHash: string,
  outputIndex: number,
  address: string,
  amount: { unit: string; quantity: string }[],
  plutusData?: string,
): UTxO => ({
  input: { txHash, outputIndex },
  output: { address, amount, ...(plutusData ? { plutusData } : {}) },
});

const lovelace = (n: bigint) => [{ unit: "lovelace", quantity: n.toString() }];

/**
 * An active treasury of `signers` (stored in on-chain order) and `threshold`, inserted as if its
 * creation had confirmed, and its UTxOs on the fake chain: the settings one (inline datum, NFT)
 * at `cd…#0`, then one fund UTxO per entry of `funds` at `f1…#0`, `f2…#1`, …
 */
async function treasury(
  s: Setup,
  {
    signers = ["alice", "bob", "eve", "fay"] as Who[],
    threshold = 2,
    status = "active" as "active" | "creating",
    settingsLovelace = 5n * ADA,
    funds = [20n * ADA, 10n * ADA],
    spendRules = [] as StoredRule[],
  } = {},
) {
  s.seeds += 1;
  const seed = { txHash: "5e".repeat(32), outputIndex: s.seeds };
  const made = accountFor(seed, 0);
  const ordered: StoredSigner[] = orderSigners(
    signers.map((w) => ({ memberId: s.ids[w], chain: s.chainOf[w], key: s.keys[w] })),
  );
  const stored: StoredSettings = { signers: ordered, threshold, spendRules };
  const [row] = await s.db
    .insert(accounts)
    .values({
      organizationId: s.org.id,
      name: `Treasury ${s.seeds}`,
      parameters: { seed },
      settings: stored,
      scriptHash: made.scriptHash,
      address: made.bech32,
      network: "preprod",
      status,
    })
    .returning();
  if (!row) throw new Error("no account");
  await s.db
    .insert(accountMembers)
    .values(
      ordered.map((x, signerIndex) => ({ accountId: row.id, memberId: x.memberId, signerIndex })),
    );
  const nft = made.scriptHash + SETTINGS_TOKEN_NAME;
  const datum = serialiseHex(accountSettingsData(toAccountSettings(stored)));
  const settingsUtxo = utxo(
    "cd".repeat(32),
    0,
    made.bech32,
    [...lovelace(settingsLovelace), { unit: nft, quantity: "1" }],
    datum,
  );
  const fundUtxos = funds.map((q, i) => utxo(`f${i + 1}`.repeat(32), i, made.bech32, lovelace(q)));
  s.chain.utxos.set(made.bech32, [settingsUtxo, ...fundUtxos]);
  return {
    id: row.id,
    address: made.bech32,
    scriptHash: made.scriptHash,
    nft,
    stored,
    settingsUtxo,
    fundUtxos,
    /** Signer index of a member in the stored order. */
    indexOf: (w: Who) => ordered.findIndex((x) => x.memberId === s.ids[w]),
  };
}

type Treasury = Awaited<ReturnType<typeof treasury>>;

const refOf = (u: UTxO) => ({ txHash: u.input.txHash, outputIndex: u.input.outputIndex });
const sumLovelace = (os: { assets: { unit: string; quantity: string }[] }[]) =>
  os.reduce((n, o) => n + BigInt(o.assets.find((a) => a.unit === "lovelace")?.quantity ?? "0"), 0n);
const lovelaceIn = (as: { unit: string; quantity: string }[]) =>
  BigInt(as.find((a) => a.unit === "lovelace")?.quantity ?? "0");

const payment = (quantity: bigint, recipient = bob.address) => ({
  recipient,
  unit: "lovelace",
  quantity: quantity.toString(),
  purpose: "December hosting",
});

const preview = (s: Setup, t: Treasury, cookie: string, body: object) =>
  send(s.app, "POST", `/api/accounts/${t.id}/transactions/preview`, cookie, body);

async function previewSpend(
  s: Setup,
  t: Treasury,
  quantity: bigint,
  approvers?: Who[],
  cookie = s.cookies.alice,
) {
  const res = await preview(s, t, cookie, {
    kind: "spend",
    request: payment(quantity),
    ...(approvers ? { approverMemberIds: approvers.map((w) => s.ids[w]) } : {}),
  });
  expect(res.statusCode, res.body).toBe(200);
  return res.json() as TransactionPreview;
}

/** Previews and publishes a payment as Alice; answers the published proposal. */
async function proposeSpend(s: Setup, t: Treasury, quantity: bigint, approvers: Who[]) {
  const reviewed = await previewSpend(s, t, quantity, approvers);
  const res = await send(s.app, "POST", `/api/accounts/${t.id}/transactions`, s.cookies.alice, {
    kind: "spend",
    request: payment(quantity),
    approverMemberIds: approvers.map((w) => s.ids[w]),
    previewHash: reviewed.previewHash,
  });
  expect(res.statusCode, res.body).toBe(200);
  return { preview: reviewed, detail: res.json() as TransactionDetail };
}

const readTx = async (s: Setup, id: string, cookie = s.cookies.alice) => {
  const res = await send(s.app, "GET", `/api/transactions/${id}`, cookie);
  expect(res.statusCode, res.body).toBe(200);
  return res.json() as TransactionDetail;
};

const approve = (s: Setup, id: string, cookie: string, signature: string) =>
  send(s.app, "POST", `/api/transactions/${id}/approvals`, cookie, { signature });

const buildAs = async (
  s: Setup,
  id: string,
  cookie = s.cookies.alice,
  wallet?: Awaited<ReturnType<typeof testWallet>>,
) =>
  send(s.app, "POST", `/api/transactions/${id}/build`, cookie, {
    wallet: (wallet ?? (await testWallet())).context,
  });

const witness = async (s: Setup, id: string, cookie: string, words: string[], cbor: string) =>
  send(s.app, "POST", `/api/transactions/${id}/witnesses`, cookie, {
    witness: await (await testWallet(50_000_000n, words)).signTx(cbor),
  });

const reservationsOf = async (s: Setup, transactionId: string) =>
  (await s.db.select().from(reservedUtxos).where(eq(reservedUtxos.transactionId, transactionId)))
    .map((r) => r.utxo)
    .sort();

const participant = (d: { participants: TransactionDetail["participants"] }, memberId: string) =>
  d.participants.find((p) => p.memberId === memberId);

// Every test opens its own database and signs six wallets in: more than the global default.
const SLOW = { timeout: 60_000 };

describe("previewing a payment", SLOW, () => {
  it("chooses the proposer and the next signer, pays the recipient and returns the change", async () => {
    const s = await setup();
    await using _ = s.harness;
    const t = await treasury(s);
    const reviewed = await previewSpend(s, t, 5n * ADA);

    expect(reviewed.kind).toBe("spend");
    expect(reviewed.threshold).toBe(2);
    // Alice's key sorts first: the default group is Alice and the next signer, Bob.
    expect(t.indexOf("alice")).toBe(0);
    expect(reviewed.participants.map((p) => p.memberId)).toEqual([s.ids.alice, s.ids.bob]);
    expect(reviewed.participants[0]).toMatchObject({
      isProposer: true,
      chain: "cardano",
      key: alice.keyHash,
      index: 0,
    });
    expect(reviewed.eligibleApprovers.map((x) => x.memberId)).toEqual(
      t.stored.signers.map((x) => x.memberId),
    );

    // The richest fund UTxO alone covers it; the settings UTxO is never spent as funds.
    expect(reviewed.inputs).toEqual([refOf(t.fundUtxos[0] as UTxO)]);
    expect(reviewed.outputs).toHaveLength(2);
    expect(reviewed.outputs[0]).toMatchObject({ address: bob.address, toTreasury: false });
    expect(lovelaceIn(reviewed.outputs[0]?.assets ?? [])).toBe(5n * ADA);
    expect(reviewed.outputs[1]).toMatchObject({ address: t.address, toTreasury: true });
    expect(lovelaceIn(reviewed.outputs[1]?.assets ?? [])).toBe(15n * ADA);
    expect(sumLovelace(reviewed.outputs)).toBe(20n * ADA);

    expect(reviewed.summary).toMatchObject({
      kind: "spend",
      recipient: bob.address,
      unit: "lovelace",
      quantity: (5n * ADA).toString(),
      accompanyingLovelace: "0",
      purpose: "December hosting",
    });
    expect(reviewed.previewHash).toMatch(/^[0-9a-f]{64}$/);
    expect(BigInt(reviewed.estimatedFee)).toBeGreaterThan(0n);
    // Nothing stored, nothing reserved.
    expect(await s.db.select().from(reservedUtxos)).toEqual([]);
    const list = await send(s.app, "GET", `/api/accounts/${t.id}/transactions`, s.cookies.alice);
    expect((list.json() as TransactionList).items).toEqual([]);
  });

  it("is the same preview twice over the same chain state", async () => {
    const s = await setup();
    await using _ = s.harness;
    const t = await treasury(s);
    const a = await previewSpend(s, t, 5n * ADA, ["alice", "eve"]);
    const b = await previewSpend(s, t, 5n * ADA, ["eve", "alice"]);
    expect(b.previewHash).toBe(a.previewHash);
    expect(a.participants.map((p) => p.memberId)).toEqual([s.ids.alice, s.ids.eve]);
  });

  it("hides the treasury from a nonmember and refuses members who cannot propose", async () => {
    const s = await setup();
    await using _ = s.harness;
    const t = await treasury(s);
    const body = { kind: "spend", request: payment(5n * ADA) };

    const outsider = await preview(s, t, s.cookies.outsider, body);
    expect(outsider.statusCode).toBe(404);

    const asBob = await preview(s, t, s.cookies.bob, body);
    expect(asBob.statusCode).toBe(403);
    expect(asBob.json().code).toBe("NOT_AN_ADMIN");

    // Admins, but no Cardano key in this treasury: Eve signs with Ethereum, Dan is not in it.
    for (const cookie of [s.cookies.eve, s.cookies.dan]) {
      const res = await preview(s, t, cookie, body);
      expect(res.statusCode, res.body).toBe(403);
      expect(res.json().code).toBe("PROPOSER_NOT_CARDANO_SIGNER");
    }
  });

  it("refuses a treasury that is not active yet", async () => {
    const s = await setup();
    await using _ = s.harness;
    const t = await treasury(s, { status: "creating" });
    const res = await preview(s, t, s.cookies.alice, { kind: "spend", request: payment(5n * ADA) });
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    expect(res.json().code).toBe("ACCOUNT_NOT_ACTIVE");
  });

  it.each([
    ["too few", ["alice"] as Who[]],
    ["too many", ["alice", "bob", "eve"] as Who[]],
    ["without the proposer", ["bob", "eve"] as Who[]],
    ["with a member who is not a signer of this treasury", ["alice", "dan"] as Who[]],
  ])("refuses approvers %s with INVALID_APPROVERS", async (_name, approvers) => {
    const s = await setup();
    await using _ = s.harness;
    const t = await treasury(s);
    const res = await preview(s, t, s.cookies.alice, {
      kind: "spend",
      request: payment(5n * ADA),
      approverMemberIds: approvers.map((w) => s.ids[w]),
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe("INVALID_APPROVERS");
  });

  it("refuses recipients and amounts it cannot pay", async () => {
    const s = await setup();
    await using _ = s.harness;
    const t = await treasury(s);
    const codeFor = async (request: object) => {
      const res = await preview(s, t, s.cookies.alice, { kind: "spend", request });
      expect(res.statusCode, res.body).toBeGreaterThanOrEqual(400);
      expect(res.statusCode).toBeLessThan(500);
      return res.json().code as string;
    };
    // Shaped like an address, but not one.
    expect(await codeFor(payment(5n * ADA, "addr_test1qqqqqqqqqqqqqqqqqqqq"))).toBe(
      "INVALID_RECIPIENT",
    );
    // A script address: the treasury itself.
    expect(await codeFor(payment(5n * ADA, t.address))).toBe("INVALID_RECIPIENT");
    const mainnet = serializeAddressObj(pubKeyAddress(bob.keyHash), 1);
    expect(mainnet).toMatch(/^addr1/);
    expect(await codeFor(payment(5n * ADA, mainnet))).toBe("WRONG_NETWORK");
    expect(await codeFor(payment(100_000n))).toBe("AMOUNT_TOO_SMALL");
    expect(await codeFor(payment(100n * ADA))).toBe("INSUFFICIENT_TREASURY_FUNDS");
  });

  it("never counts the settings UTxO as funds", async () => {
    const s = await setup();
    await using _ = s.harness;
    // 50 ADA sit with the settings NFT, 3 ADA are funds: 10 ADA cannot be paid.
    const t = await treasury(s, { settingsLovelace: 50n * ADA, funds: [3n * ADA] });
    const res = await preview(s, t, s.cookies.alice, {
      kind: "spend",
      request: payment(10n * ADA),
    });
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    expect(res.json().code).toBe("INSUFFICIENT_TREASURY_FUNDS");
    const small = await previewSpend(s, t, 2n * ADA);
    expect(small.inputs).toEqual([refOf(t.fundUtxos[0] as UTxO)]);
  });
});

describe("publishing a payment", SLOW, () => {
  it("stores the proposal, fixes its digest and reserves its inputs", async () => {
    const s = await setup();
    await using _ = s.harness;
    const t = await treasury(s);
    const { preview: reviewed, detail } = await proposeSpend(s, t, 5n * ADA, ["alice", "eve"]);

    expect(detail.kind).toBe("spend");
    expect(detail.status).toBe("awaiting_approvals");
    expect(detail.phase).toBe("external_approvals");
    expect(detail.accountId).toBe(t.id);
    expect(detail.organizationId).toBe(s.org.id);
    expect(detail.proposedBy?.memberId).toBe(s.ids.alice);
    expect(detail.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(detail.approvalMessage).toBe(detail.digest?.toUpperCase());
    expect(detail.inputs).toEqual(reviewed.inputs);
    expect(detail.outputs).toEqual(reviewed.outputs);
    expect(detail.settingsRef).toEqual(refOf(t.settingsUtxo));
    expect(detail.built).toBeNull();
    expect(detail.txHash).toBeNull();
    expect(detail.proposalExpiresAt).not.toBeNull();
    expect(detail.threshold).toBe(2);
    expect(detail.approvals).toEqual({ collected: 0, required: 2 });
    expect(participant(detail, s.ids.alice)?.state).toBe("waiting_transaction");
    expect(participant(detail, s.ids.eve)?.state).toBe("waiting_approval");

    const fund = t.fundUtxos[0] as UTxO;
    expect(await reservationsOf(s, detail.id)).toEqual([
      `${fund.input.txHash}#${fund.input.outputIndex}`,
    ]);
    const balanceRes = await send(s.app, "GET", `/api/accounts/${t.id}/balance`, s.cookies.bob);
    expect(balanceRes.statusCode, balanceRes.body).toBe(200);
    const balance = balanceRes.json() as AccountBalance;
    const byRef = new Map(balance.utxos.map((u) => [`${u.txHash}#${u.outputIndex}`, u]));
    expect(byRef.get(`${fund.input.txHash}#0`)?.reservedByTransactionId).toBe(detail.id);
    expect(byRef.get(`${"cd".repeat(32)}#0`)).toMatchObject({
      holdsSettings: true,
      reservedByTransactionId: null,
    });
    expect(lovelaceIn(balance.reservedAssets)).toBe(20n * ADA);
    expect(lovelaceIn(balance.availableAssets)).toBe(10n * ADA);
    expect(balance.settingsAssets).toEqual([
      { unit: "lovelace", quantity: (5n * ADA).toString() },
      { unit: t.nft, quantity: "1" },
    ]);
    expect(lovelaceIn(balance.assets)).toBe(35n * ADA);

    // Members read it; the Ethereum signer is asked to approve, the proposer is not asked yet.
    expect((await readTx(s, detail.id, s.cookies.eve)).myAction).toBe("approve");
    expect((await readTx(s, detail.id, s.cookies.alice)).myAction).toBeNull();
    const outsider = await send(s.app, "GET", `/api/transactions/${detail.id}`, s.cookies.outsider);
    expect(outsider.statusCode).toBe(404);
  });

  it("refuses a stale preview and stores nothing", async () => {
    const s = await setup();
    await using _ = s.harness;
    const t = await treasury(s);
    const res = await send(s.app, "POST", `/api/accounts/${t.id}/transactions`, s.cookies.alice, {
      kind: "spend",
      request: payment(5n * ADA),
      approverMemberIds: [s.ids.alice, s.ids.eve],
      previewHash: "00".repeat(32),
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe("PREVIEW_STALE");
    expect(await s.db.select().from(reservedUtxos)).toEqual([]);
  });

  it("refuses a stale preview once the treasury's funds changed", async () => {
    const s = await setup();
    await using _ = s.harness;
    const t = await treasury(s);
    const reviewed = await previewSpend(s, t, 5n * ADA, ["alice", "eve"]);
    // A richer deposit arrives: the same payment would now pick another input.
    s.chain.utxos.get(t.address)?.push(utxo("f9".repeat(32), 7, t.address, lovelace(90n * ADA)));
    const res = await send(s.app, "POST", `/api/accounts/${t.id}/transactions`, s.cookies.alice, {
      kind: "spend",
      request: payment(5n * ADA),
      approverMemberIds: [s.ids.alice, s.ids.eve],
      previewHash: reviewed.previewHash,
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe("PREVIEW_STALE");
  });

  it("keeps two proposals off the same UTxO, and lets disjoint ones coexist", async () => {
    const s = await setup();
    await using _ = s.harness;
    const t = await treasury(s);
    // Reviewed before the first one is published: both picked the 20 ADA UTxO.
    const late = await previewSpend(s, t, 15n * ADA, ["alice", "eve"]);
    const first = await proposeSpend(s, t, 15n * ADA, ["alice", "eve"]);
    expect(first.detail.inputs).toEqual([refOf(t.fundUtxos[0] as UTxO)]);

    const racing = await send(
      s.app,
      "POST",
      `/api/accounts/${t.id}/transactions`,
      s.cookies.alice,
      {
        kind: "spend",
        request: payment(15n * ADA),
        approverMemberIds: [s.ids.alice, s.ids.eve],
        previewHash: late.previewHash,
      },
    );
    expect(racing.statusCode).toBe(409);
    expect(racing.json().code).toBe("FUNDS_RESERVED");

    // 30 ADA in total would cover it, but 20 of them are held.
    const held = await preview(s, t, s.cookies.alice, {
      kind: "spend",
      request: payment(15n * ADA),
    });
    expect(held.statusCode).toBe(409);
    expect(held.json().code).toBe("FUNDS_RESERVED");

    const second = await proposeSpend(s, t, 5n * ADA, ["alice", "bob"]);
    expect(second.detail.inputs).toEqual([refOf(t.fundUtxos[1] as UTxO)]);
    expect(second.detail.status).toBe("awaiting_approvals");
    expect((await reservationsOf(s, first.detail.id)).length).toBe(1);
    expect((await reservationsOf(s, second.detail.id)).length).toBe(1);
    expect(await s.db.select().from(reservedUtxos)).toHaveLength(2);
  });
});

describe("listing a treasury's transactions", SLOW, () => {
  it("filters pending and history, counts pending, and pages with a cursor", async () => {
    const s = await setup();
    await using _ = s.harness;
    const t = await treasury(s);
    const first = await proposeSpend(s, t, 5n * ADA, ["alice", "eve"]);
    const second = await proposeSpend(s, t, 5n * ADA, ["alice", "bob"]);
    const discarded = await send(
      s.app,
      "POST",
      `/api/transactions/${first.detail.id}/discard`,
      s.cookies.alice,
    );
    expect(discarded.statusCode, discarded.body).toBe(200);

    const list = async (query: string, cookie = s.cookies.bob) => {
      const res = await send(s.app, "GET", `/api/accounts/${t.id}/transactions?${query}`, cookie);
      expect(res.statusCode, res.body).toBe(200);
      return res.json() as TransactionList;
    };
    const pending = await list("filter=pending");
    expect(pending.items.map((i) => i.id)).toEqual([second.detail.id]);
    expect(pending.pendingCount).toBe(1);
    const history = await list("filter=history");
    expect(history.items.map((i) => [i.id, i.status])).toEqual([[first.detail.id, "expired"]]);
    expect(history.pendingCount).toBe(1);
    expect(history.items[0]?.error?.code).toBe("DISCARDED");

    const page1 = await list("filter=all&limit=1");
    expect(page1.items).toHaveLength(1);
    expect(page1.nextCursor).not.toBeNull();
    const page2 = await list(
      `filter=all&limit=1&cursor=${encodeURIComponent(page1.nextCursor as string)}`,
    );
    expect(page2.items).toHaveLength(1);
    expect(page2.nextCursor).toBeNull();
    expect([...page1.items, ...page2.items].map((i) => i.id).sort()).toEqual(
      [first.detail.id, second.detail.id].sort(),
    );
    // Newest first.
    expect(page1.items[0]?.id).toBe(second.detail.id);

    const outsider = await send(
      s.app,
      "GET",
      `/api/accounts/${t.id}/transactions`,
      s.cookies.outsider,
    );
    expect(outsider.statusCode).toBe(404);
  });
});

describe("external approvals", SLOW, () => {
  it("takes the selected Ethereum signer's approval of the exact message, once", async () => {
    const s = await setup();
    await using _ = s.harness;
    const t = await treasury(s);
    const { detail } = await proposeSpend(s, t, 5n * ADA, ["alice", "eve"]);
    const message = detail.approvalMessage as string;

    const lowercase = await approve(
      s,
      detail.id,
      s.cookies.eve,
      ethereumWalletSign(EVE_KEY, message.toLowerCase()),
    );
    expect(lowercase.statusCode).toBe(400);
    expect(lowercase.json().code).toBe("INVALID_APPROVAL");
    const otherKey = await approve(
      s,
      detail.id,
      s.cookies.eve,
      ethereumWalletSign(STRANGER_KEY, message),
    );
    expect(otherKey.statusCode).toBe(400);
    expect(otherKey.json().code).toBe("INVALID_APPROVAL");

    // Fay signs this treasury but was not selected; Bob and Alice sign on Cardano.
    for (const [cookie, key] of [
      [s.cookies.fay, FAY_KEY],
      [s.cookies.bob, EVE_KEY],
      [s.cookies.alice, EVE_KEY],
    ] as const) {
      const res = await approve(s, detail.id, cookie, ethereumWalletSign(key, message));
      expect(res.statusCode, res.body).toBe(403);
      expect(res.json().code).toBe("APPROVAL_NOT_A_SIGNER");
    }
    const outsider = await approve(
      s,
      detail.id,
      s.cookies.outsider,
      ethereumWalletSign(OUTSIDER_KEY, message),
    );
    expect(outsider.statusCode).toBe(404);
    expect(await s.db.select().from(approvals)).toEqual([]);

    const ok = await approve(s, detail.id, s.cookies.eve, ethereumWalletSign(EVE_KEY, message));
    expect(ok.statusCode, ok.body).toBe(200);
    const approved = ok.json() as TransactionDetail;
    expect(participant(approved, s.ids.eve)?.state).toBe("approved");
    expect(approved.phase).toBe("ready_to_build");
    expect(approved.status).toBe("awaiting_approvals");
    expect(approved.approvals.collected).toBe(1);
    const rows = await s.db.select().from(approvals).where(eq(approvals.transactionId, detail.id));
    expect(rows.map((r) => [r.signerIndex, r.chain, r.digest])).toEqual([
      [t.indexOf("eve"), "ethereum", detail.digest],
    ]);
    expect((await readTx(s, detail.id, s.cookies.alice)).myAction).toBe("build");
    expect((await readTx(s, detail.id, s.cookies.eve)).myAction).toBeNull();

    const twice = await approve(s, detail.id, s.cookies.eve, ethereumWalletSign(EVE_KEY, message));
    expect(twice.statusCode).toBe(409);
    expect(twice.json().code).toBe("ALREADY_SIGNED");
  });

  it("is ready to prepare at once when every selected signer is on Cardano", async () => {
    const s = await setup();
    await using _ = s.harness;
    const t = await treasury(s);
    const { detail } = await proposeSpend(s, t, 5n * ADA, ["alice", "bob"]);
    expect(detail.status).toBe("awaiting_approvals");
    expect(detail.phase).toBe("ready_to_build");
    expect(participant(detail, s.ids.bob)?.state).toBe("waiting_transaction");
    expect((await readTx(s, detail.id)).myAction).toBe("build");
  });
});

describe("preparing the final transaction", SLOW, () => {
  it("is for the proposer, after the approvals, with their own wallet; then fixed", async () => {
    const s = await setup();
    await using _ = s.harness;
    const t = await treasury(s);
    const { detail } = await proposeSpend(s, t, 5n * ADA, ["alice", "eve"]);
    const message = detail.approvalMessage as string;

    const early = await buildAs(s, detail.id);
    expect(early.statusCode).toBe(409);
    expect(early.json().code).toBe("APPROVALS_MISSING");

    const ok = await approve(s, detail.id, s.cookies.eve, ethereumWalletSign(EVE_KEY, message));
    expect(ok.statusCode, ok.body).toBe(200);

    for (const cookie of [s.cookies.bob, s.cookies.eve, s.cookies.dan]) {
      expect((await buildAs(s, detail.id, cookie)).statusCode).toBe(403);
    }
    const mismatch = await buildAs(
      s,
      detail.id,
      s.cookies.alice,
      await testWallet(50_000_000n, MNEMONIC_B),
    );
    expect(mismatch.statusCode).toBeGreaterThanOrEqual(400);
    expect(mismatch.json().code).toBe("WALLET_MISMATCH");

    const res = await buildAs(s, detail.id);
    expect(res.statusCode, res.body).toBe(200);
    const built = res.json() as TransactionDetail;
    expect(built.status).toBe("awaiting_signatures");
    expect(built.phase).toBe("cardano_signatures");
    expect(built.built).not.toBeNull();
    const view = built.built as NonNullable<TransactionDetail["built"]>;
    expect(view.cbor.length).toBeGreaterThan(100);
    expect(view.txHash).toMatch(/^[0-9a-f]{64}$/);
    expect(built.txHash).toBe(view.txHash);
    expect(BigInt(view.fee)).toBeGreaterThan(0n);
    expect(view.validUntil).not.toBeNull();
    expect(built.validUntil).toBe(view.validUntil);
    expect(view.requiredKeys).toContain(alice.keyHash);
    expect(view.missingKeys.map((k) => k.keyHash)).toContain(alice.keyHash);
    expect(view.canSubmit).toBe(false);
    expect(participant(built, s.ids.alice)?.state).toBe("waiting_signature");
    expect(participant(built, s.ids.eve)?.state).toBe("approved");
    expect(built.unsignedCbor).toBe(view.cbor);
    expect((await readTx(s, detail.id)).myAction).toBe("sign");

    // The body spends exactly the approved inputs, pays the approved outputs, and has a limit.
    const body = deserializeTx(view.cbor).body();
    const spent = body
      .inputs()
      .values()
      .map((i) => `${i.transactionId()}#${i.index()}`);
    for (const input of detail.inputs)
      expect(spent).toContain(`${input.txHash}#${input.outputIndex}`);
    expect(spent).not.toContain(`${"cd".repeat(32)}#0`);
    const outs = body.outputs().map((o) => [o.address().toBech32(), o.amount().coin().toString()]);
    for (const o of detail.outputs) {
      expect(outs).toContainEqual([o.address, lovelaceIn(o.assets).toString()]);
    }
    expect(body.ttl()).toBeDefined();

    const again = await buildAs(s, detail.id);
    expect(again.statusCode, again.body).toBe(200);
    expect((again.json() as TransactionDetail).built?.txHash).toBe(view.txHash);
    expect((again.json() as TransactionDetail).built?.cbor).toBe(view.cbor);

    const late = await approve(s, detail.id, s.cookies.eve, ethereumWalletSign(EVE_KEY, message));
    expect(late.statusCode).toBe(409);
    expect(late.json().code).toBe("TRANSACTION_ALREADY_BUILT");
  });

  it("expires the proposal when one of its treasury inputs was spent elsewhere", async () => {
    const s = await setup();
    await using _ = s.harness;
    const t = await treasury(s);
    const { detail } = await proposeSpend(s, t, 5n * ADA, ["alice", "bob"]);
    // The 20 ADA UTxO is gone from the chain.
    s.chain.utxos.set(t.address, [t.settingsUtxo, t.fundUtxos[1] as UTxO]);
    const res = await buildAs(s, detail.id);
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe("INPUTS_SPENT");
    const read = await readTx(s, detail.id);
    expect(read.status).toBe("expired");
    expect(read.error?.code).toBe("INPUTS_SPENT");
    expect(read.built).toBeNull();
    expect(await reservationsOf(s, detail.id)).toEqual([]);
  });
});

describe("spend rules", SLOW, () => {
  const unlockAfter = (time: number): StoredRule => ({
    script: ruleScript("unlock_after", 0).hash,
    config: serialiseHex(unlockAfterConfig(BigInt(time))),
  });
  const spendLimit = (lovelace: bigint): StoredRule => ({
    script: ruleScript("spend_limit", 0).hash,
    config: serialiseHex(spendLimitConfig({ lovelace })),
  });
  const codeOf = async (s: Setup, t: Treasury, quantity: bigint) => {
    const res = await preview(s, t, s.cookies.alice, { kind: "spend", request: payment(quantity) });
    expect(res.statusCode, res.body).toBeGreaterThanOrEqual(400);
    expect(res.statusCode).toBeLessThan(500);
    return res.json().code as string;
  };
  /** Proposes, has Eve approve, and builds the final transaction as Alice. */
  const proposeAndBuild = async (s: Setup, t: Treasury, quantity: bigint) => {
    const { detail } = await proposeSpend(s, t, quantity, ["alice", "eve"]);
    const message = detail.approvalMessage as string;
    const ok = await approve(s, detail.id, s.cookies.eve, ethereumWalletSign(EVE_KEY, message));
    expect(ok.statusCode, ok.body).toBe(200);
    const res = await buildAs(s, detail.id);
    expect(res.statusCode, res.body).toBe(200);
    const view = (res.json() as TransactionDetail).built as NonNullable<TransactionDetail["built"]>;
    return deserializeTx(view.cbor).body();
  };
  /** The reward addresses the body withdraws from (bech32 keys). */
  const withdrawalsOf = (body: Awaited<ReturnType<typeof proposeAndBuild>>) =>
    [...(body.withdrawals()?.keys() ?? [])].map(String);

  it("refuses a payment while the funds are locked", async () => {
    const s = await setup();
    await using _ = s.harness;
    const t = await treasury(s, { spendRules: [unlockAfter(Date.now() + 86_400_000)] });
    expect(await codeOf(s, t, 5n * ADA)).toBe("FUNDS_LOCKED");
  });

  it("builds a payment once unlocked, valid only from the unlock time", async () => {
    const s = await setup();
    await using _ = s.harness;
    const unlock = Date.now() - 60_000;
    const t = await treasury(s, { spendRules: [unlockAfter(unlock)] });
    const body = await proposeAndBuild(s, t, 5n * ADA);
    expect(body.validityStartInterval()).toBeDefined();
    expect(withdrawalsOf(body)).toContain(ruleScript("unlock_after", 0).rewardAddress);
  });

  it("refuses a payment over the limit, and builds one within it", async () => {
    const s = await setup();
    await using _ = s.harness;
    const t = await treasury(s, { spendRules: [spendLimit(10n * ADA)] });
    expect(await codeOf(s, t, 15n * ADA)).toBe("SPEND_LIMIT_EXCEEDED");
    const body = await proposeAndBuild(s, t, 10n * ADA);
    expect(withdrawalsOf(body)).toContain(ruleScript("spend_limit", 0).rewardAddress);
  });

  it("refuses a payment when a rule is not registered on the network", async () => {
    const s = await setup();
    await using _ = s.harness;
    s.chain.unregistered.add(ruleScript("spend_limit", 0).rewardAddress);
    const t = await treasury(s, { spendRules: [spendLimit(10n * ADA)] });
    expect(await codeOf(s, t, 5n * ADA)).toBe("SPEND_RULE_NOT_REGISTERED");
  });

  it("refuses a rule it cannot run, and a configuration its rule cannot read", async () => {
    const s = await setup();
    await using _ = s.harness;
    const unknown = await treasury(s, {
      spendRules: [{ script: "a1".repeat(28), config: serialiseHex(unlockAfterConfig(0n)) }],
    });
    expect(await codeOf(s, unknown, 5n * ADA)).toBe("UNSUPPORTED_SPEND_RULE");
    const garbled = await treasury(s, {
      spendRules: [{ script: ruleScript("unlock_after", 0).hash, config: "4100" }],
    });
    expect(await codeOf(s, garbled, 5n * ADA)).toBe("UNSUPPORTED_SPEND_RULE");
    // The treasury's view shows both as rules Khoom cannot read.
    for (const t of [unknown, garbled]) {
      const res = await send(s.app, "GET", `/api/accounts/${t.id}`, s.cookies.alice);
      expect(res.statusCode, res.body).toBe(200);
      expect((res.json() as TreasuryAccount).settings.spendRules).toEqual([
        {
          kind: "unknown",
          script: t.stored.spendRules[0]?.script,
          config: t.stored.spendRules[0]?.config,
        },
      ]);
    }
  });
});

describe("Cardano witnesses, submission and confirmation", SLOW, () => {
  it("submits once the only Cardano signer of the group signs, and confirms from the chain", async () => {
    const s = await setup();
    await using _ = s.harness;
    const t = await treasury(s);
    const { detail } = await proposeSpend(s, t, 5n * ADA, ["alice", "eve"]);
    await approve(
      s,
      detail.id,
      s.cookies.eve,
      ethereumWalletSign(EVE_KEY, detail.approvalMessage as string),
    );
    const built = (await buildAs(s, detail.id)).json() as TransactionDetail;
    const cbor = built.built?.cbor as string;

    // Bob signs this treasury, not this transaction.
    const fromBob = await witness(s, detail.id, s.cookies.bob, MNEMONIC_B, cbor);
    expect(fromBob.statusCode).toBe(403);

    const res = await witness(s, detail.id, s.cookies.alice, MNEMONIC_A, cbor);
    expect(res.statusCode, res.body).toBe(200);
    const signed = res.json() as TransactionDetail;
    expect(signed.status).toBe("submitted");
    expect(signed.phase).toBe("submitted");
    expect(participant(signed, s.ids.alice)?.state).toBe("signed");
    expect(signed.approvals).toEqual({ collected: 2, required: 2 });
    expect(s.chain.submitted).toHaveLength(1);
    expect(
      deserializeTx(s.chain.submitted[0] as string)
        .witnessSet()
        .vkeys()
        ?.size(),
    ).toBe(1);

    // Not on chain yet: still submitted, still reserved.
    expect((await readTx(s, detail.id)).status).toBe("submitted");
    expect(await reservationsOf(s, detail.id)).not.toEqual([]);

    const txHash = signed.txHash as string;
    s.chain.statuses.set(txHash, "valid");
    s.chain.utxos.set(t.address, [
      t.settingsUtxo,
      t.fundUtxos[1] as UTxO,
      utxo(txHash, 1, t.address, lovelace(15n * ADA)),
    ]);
    const done = await readTx(s, detail.id);
    expect(done.status).toBe("confirmed");
    expect(done.phase).toBe("confirmed");
    expect(done.myAction).toBeNull();
    expect(await reservationsOf(s, detail.id)).toEqual([]);
    expect(
      await s.db.select().from(approvals).where(eq(approvals.transactionId, detail.id)),
    ).toEqual([]);
    // The working approvals are gone, but Eve's approval stays on record.
    expect(participant(done, s.ids.eve)?.state).toBe("approved");
    expect(done.approvals).toEqual({ collected: 2, required: 2 });
    const list = (
      await send(s.app, "GET", `/api/accounts/${t.id}/transactions?filter=pending`, s.cookies.alice)
    ).json() as TransactionList;
    expect(list.pendingCount).toBe(0);
  });

  it("waits for the second Cardano signer of the group", async () => {
    const s = await setup();
    await using _ = s.harness;
    const t = await treasury(s);
    const { detail } = await proposeSpend(s, t, 5n * ADA, ["alice", "bob"]);
    const res = await buildAs(s, detail.id);
    expect(res.statusCode, res.body).toBe(200);
    const built = res.json() as TransactionDetail;
    const view = built.built as NonNullable<TransactionDetail["built"]>;
    expect(view.requiredKeys).toEqual(expect.arrayContaining([alice.keyHash, bob.keyHash]));

    const first = await witness(s, detail.id, s.cookies.alice, MNEMONIC_A, view.cbor);
    expect(first.statusCode, first.body).toBe(200);
    const half = first.json() as TransactionDetail;
    expect(half.status).toBe("awaiting_signatures");
    expect(half.phase).toBe("cardano_signatures");
    expect(participant(half, s.ids.alice)?.state).toBe("signed");
    expect(participant(half, s.ids.bob)?.state).toBe("waiting_signature");
    expect(half.built?.missingKeys.map((k) => k.keyHash)).toEqual([bob.keyHash]);
    expect(s.chain.submitted).toHaveLength(0);
    expect((await readTx(s, detail.id, s.cookies.bob)).myAction).toBe("sign");

    const again = await witness(s, detail.id, s.cookies.alice, MNEMONIC_A, view.cbor);
    expect(again.statusCode).toBe(409);
    expect(again.json().code).toBe("ALREADY_SIGNED");

    const second = await witness(s, detail.id, s.cookies.bob, MNEMONIC_B, view.cbor);
    expect(second.statusCode, second.body).toBe(200);
    expect((second.json() as TransactionDetail).status).toBe("submitted");
    expect(s.chain.submitted).toHaveLength(1);
    expect(
      deserializeTx(s.chain.submitted[0] as string)
        .witnessSet()
        .vkeys()
        ?.size(),
    ).toBe(2);
  });
});

describe("discarding a proposal", SLOW, () => {
  it("lets the proposer or an admin drop an unbuilt proposal and frees its funds", async () => {
    const s = await setup();
    await using _ = s.harness;
    const t = await treasury(s);
    const first = await proposeSpend(s, t, 15n * ADA, ["alice", "eve"]);
    const url = `/api/transactions/${first.detail.id}/discard`;
    expect((await send(s.app, "POST", url, s.cookies.bob)).statusCode).toBe(403);
    expect((await send(s.app, "POST", url, s.cookies.outsider)).statusCode).toBe(404);

    const res = await send(s.app, "POST", url, s.cookies.alice);
    expect(res.statusCode, res.body).toBe(200);
    const dropped = res.json() as TransactionDetail;
    expect(dropped.status).toBe("expired");
    expect(dropped.phase).toBe("expired");
    expect(dropped.error?.code).toBe("DISCARDED");
    expect(await reservationsOf(s, first.detail.id)).toEqual([]);

    // The same input can be proposed again; Dan, an admin, may discard someone else's.
    const second = await proposeSpend(s, t, 15n * ADA, ["alice", "eve"]);
    expect(second.detail.inputs).toEqual(first.detail.inputs);
    const byDan = await send(
      s.app,
      "POST",
      `/api/transactions/${second.detail.id}/discard`,
      s.cookies.dan,
    );
    expect(byDan.statusCode, byDan.body).toBe(200);
    expect((byDan.json() as TransactionDetail).error?.code).toBe("DISCARDED");
    const late = await approve(
      s,
      second.detail.id,
      s.cookies.eve,
      ethereumWalletSign(EVE_KEY, second.detail.approvalMessage as string),
    );
    expect(late.statusCode).toBeGreaterThanOrEqual(400);
  });

  it("refuses to discard a built transaction", async () => {
    const s = await setup();
    await using _ = s.harness;
    const t = await treasury(s);
    const { detail } = await proposeSpend(s, t, 5n * ADA, ["alice", "bob"]);
    expect((await buildAs(s, detail.id)).statusCode).toBe(200);
    const res = await send(
      s.app,
      "POST",
      `/api/transactions/${detail.id}/discard`,
      s.cookies.alice,
    );
    expect(res.statusCode).toBe(409);
    expect((await readTx(s, detail.id)).status).toBe("awaiting_signatures");
    expect(await reservationsOf(s, detail.id)).not.toEqual([]);
  });
});

describe("settings changes", SLOW, () => {
  const settingsBody = (s: Setup, next: Who[], threshold: number, approvers?: Who[]) => ({
    kind: "settings_change",
    request: { signerMemberIds: next.map((w) => s.ids[w]), threshold, purpose: "Fay leaves" },
    ...(approvers ? { approverMemberIds: approvers.map((w) => s.ids[w]) } : {}),
  });

  it("previews the change against the current settings, spending only the settings UTxO", async () => {
    const s = await setup();
    await using _ = s.harness;
    const t = await treasury(s);
    const res = await preview(s, t, s.cookies.alice, settingsBody(s, ["alice", "bob", "eve"], 2));
    expect(res.statusCode, res.body).toBe(200);
    const reviewed = res.json() as TransactionPreview;
    expect(reviewed.kind).toBe("settings_change");
    expect(reviewed.threshold).toBe(2);
    expect(reviewed.participants.map((p) => p.memberId)).toEqual([s.ids.alice, s.ids.bob]);
    expect(reviewed.summary).toMatchObject({ kind: "settings_change", purpose: "Fay leaves" });
    if (reviewed.summary.kind !== "settings_change") throw new Error("not a settings change");
    expect(reviewed.summary.before.threshold).toBe(2);
    expect(reviewed.summary.before.signers.map((x) => x.memberId)).toEqual(
      t.stored.signers.map((x) => x.memberId),
    );
    const next = orderSigners(
      (["alice", "bob", "eve"] as Who[]).map((w) => ({
        memberId: s.ids[w],
        chain: s.chainOf[w],
        key: s.keys[w],
      })),
    );
    expect(reviewed.summary.after.threshold).toBe(2);
    expect(reviewed.summary.after.signers.map((x) => [x.memberId, x.index])).toEqual(
      next.map((x, i) => [x.memberId, i]),
    );

    expect(reviewed.inputs).toEqual([refOf(t.settingsUtxo)]);
    expect(reviewed.outputs).toHaveLength(1);
    const datum = serialiseHex(
      accountSettingsData(toAccountSettings({ signers: next, threshold: 2, spendRules: [] })),
    );
    expect(reviewed.outputs[0]).toMatchObject({ address: t.address, toTreasury: true, datum });
    expect(reviewed.outputs[0]?.assets).toEqual(
      expect.arrayContaining([
        { unit: "lovelace", quantity: (5n * ADA).toString() },
        { unit: t.nft, quantity: "1" },
      ]),
    );
  });

  it("sets, keeps and removes spend rules", async () => {
    const s = await setup();
    await using _ = s.harness;
    const limit = { kind: "spend_limit", lovelace: (50n * ADA).toString() };
    const limitRule: StoredRule = {
      script: ruleScript("spend_limit", 0).hash,
      config: serialiseHex(spendLimitConfig({ lovelace: 50n * ADA })),
    };
    const signers: Who[] = ["alice", "bob", "eve", "fay"];
    const withRules = (t: Treasury, spendRules?: object[]) => {
      const body = settingsBody(s, signers, 2);
      return preview(s, t, s.cookies.alice, {
        ...body,
        request: { ...body.request, ...(spendRules ? { spendRules } : {}) },
      });
    };
    const after = (res: Awaited<ReturnType<typeof preview>>) => {
      expect(res.statusCode, res.body).toBe(200);
      const reviewed = res.json() as TransactionPreview;
      if (reviewed.summary.kind !== "settings_change") throw new Error("not a settings change");
      return { reviewed, summary: reviewed.summary };
    };
    const datumOf = (stored: StoredSettings) =>
      serialiseHex(accountSettingsData(toAccountSettings(stored)));

    // Added to a treasury without rules: the new datum carries the rule.
    const plain = await treasury(s, { settingsLovelace: 10n * ADA });
    const added = after(await withRules(plain, [limit]));
    expect(added.summary.before.spendRules).toEqual([]);
    expect(added.summary.after.spendRules).toEqual([
      {
        kind: "spend_limit",
        script: limitRule.script,
        lovelace: limit.lovelace,
        unit: null,
        quantity: null,
      },
    ]);
    expect(added.reviewed.outputs[0]?.datum).toBe(
      datumOf({ ...plain.stored, spendRules: [limitRule] }),
    );
    // The same rules again, with the same signers: nothing to change.
    const ruled = await treasury(s, { settingsLovelace: 10n * ADA, spendRules: [limitRule] });
    const same = await withRules(ruled, [limit]);
    expect(same.statusCode).toBe(400);
    expect(same.json().code).toBe("NO_CHANGE");
    // Left out, the rules stay; an empty list removes them.
    const kept = after(
      await preview(s, ruled, s.cookies.alice, settingsBody(s, ["alice", "bob", "eve"], 2)),
    );
    expect(kept.summary.after.spendRules).toEqual(kept.summary.before.spendRules);
    const removed = after(await withRules(ruled, []));
    expect(removed.summary.after.spendRules).toEqual([]);
    expect(removed.reviewed.outputs[0]?.datum).toBe(datumOf({ ...ruled.stored, spendRules: [] }));
    // A rule the chain cannot run is never set: every payment would fail after it.
    s.chain.unregistered.add(ruleScript("unlock_after", 0).rewardAddress);
    const unregistered = await withRules(plain, [
      { kind: "unlock_after", unlockAt: "2027-01-01T00:00:00Z" },
    ]);
    expect(unregistered.statusCode).toBe(409);
    expect(unregistered.json().code).toBe("SPEND_RULE_NOT_REGISTERED");
  });

  it("refuses a change whose settings would outgrow the ADA held with the NFT", async () => {
    const s = await setup();
    await using _ = s.harness;
    const t = await treasury(s, { signers: ["alice"], threshold: 1, settingsLovelace: ADA });
    const res = await preview(
      s,
      t,
      s.cookies.alice,
      settingsBody(s, ["alice", "bob", "eve", "fay"], 2),
    );
    expect(res.statusCode).toBe(422);
    expect(res.json().code).toBe("SETTINGS_TOPUP_REQUIRED");
  });

  it("replaces the settings on confirmation and expires proposals made under the old ones", async () => {
    const s = await setup();
    await using _ = s.harness;
    const t = await treasury(s);
    const spend = await proposeSpend(s, t, 5n * ADA, ["alice", "eve"]);

    const body = settingsBody(s, ["alice", "bob", "eve"], 2, ["alice", "bob"]);
    const reviewedRes = await preview(s, t, s.cookies.alice, body);
    expect(reviewedRes.statusCode, reviewedRes.body).toBe(200);
    const reviewed = reviewedRes.json() as TransactionPreview;
    const createdRes = await send(
      s.app,
      "POST",
      `/api/accounts/${t.id}/transactions`,
      s.cookies.alice,
      { ...body, previewHash: reviewed.previewHash },
    );
    expect(createdRes.statusCode, createdRes.body).toBe(200);
    const change = createdRes.json() as TransactionDetail;
    expect(change.kind).toBe("settings_change");
    expect(change.phase).toBe("ready_to_build");
    expect(await reservationsOf(s, change.id)).toEqual([`${"cd".repeat(32)}#0`]);

    // One settings change at a time: the settings UTxO is held.
    const another = await preview(s, t, s.cookies.alice, settingsBody(s, ["alice", "bob"], 1));
    expect(another.statusCode).toBeGreaterThanOrEqual(400);

    const built = await buildAs(s, change.id);
    expect(built.statusCode, built.body).toBe(200);
    const cbor = (built.json() as TransactionDetail).built?.cbor as string;
    // No fund UTxO of the treasury is spent.
    const spent = deserializeTx(cbor)
      .body()
      .inputs()
      .values()
      .map((i) => i.transactionId().toString());
    for (const f of t.fundUtxos) expect(spent).not.toContain(f.input.txHash);

    expect((await witness(s, change.id, s.cookies.alice, MNEMONIC_A, cbor)).statusCode).toBe(200);
    const sent = await witness(s, change.id, s.cookies.bob, MNEMONIC_B, cbor);
    expect(sent.statusCode, sent.body).toBe(200);
    const submitted = sent.json() as TransactionDetail;
    expect(submitted.status).toBe("submitted");

    // Until it confirms, the treasury keeps its current settings.
    const before = (
      await send(s.app, "GET", `/api/accounts/${t.id}`, s.cookies.alice)
    ).json() as TreasuryAccount;
    expect(before.settings.signers).toHaveLength(4);

    const txHash = submitted.txHash as string;
    const nextOut = change.outputs[0];
    s.chain.statuses.set(txHash, "valid");
    s.chain.utxos.set(t.address, [
      utxo(
        txHash,
        0,
        t.address,
        (nextOut?.assets ?? []).map((a) => ({ unit: a.unit, quantity: a.quantity })),
        nextOut?.datum ?? undefined,
      ),
      ...t.fundUtxos,
    ]);
    expect((await readTx(s, change.id)).status).toBe("confirmed");

    const after = (
      await send(s.app, "GET", `/api/accounts/${t.id}`, s.cookies.alice)
    ).json() as TreasuryAccount;
    expect(after.settings.threshold).toBe(2);
    expect(after.settings.signers.map((x) => x.memberId)).toEqual(
      reviewed.summary.kind === "settings_change"
        ? reviewed.summary.after.signers.map((x) => x.memberId)
        : [],
    );
    expect(after.settings.signers.map((x) => x.memberId)).not.toContain(s.ids.fay);
    const rows = await s.db.select().from(accountMembers).where(eq(accountMembers.accountId, t.id));
    expect(rows.map((r) => r.memberId).sort()).toEqual([s.ids.alice, s.ids.bob, s.ids.eve].sort());

    const stale = await readTx(s, spend.detail.id);
    expect(stale.status).toBe("expired");
    expect(stale.error?.code).toBe("SETTINGS_CHANGED");
    expect(await reservationsOf(s, spend.detail.id)).toEqual([]);
    expect(await reservationsOf(s, change.id)).toEqual([]);
  });
});

async function openPayment(s: Setup, t: Treasury, request: object = payment(2n * ADA)) {
  const body = { kind: "spend", approvalMode: "open", request };
  const reviewed = await preview(s, t, s.cookies.alice, body);
  expect(reviewed.statusCode, reviewed.body).toBe(200);
  const made = await send(s.app, "POST", `/api/accounts/${t.id}/transactions`, s.cookies.alice, {
    ...body,
    previewHash: reviewed.json().previewHash,
  });
  expect(made.statusCode, made.body).toBe(200);
  return made.json() as TransactionDetail;
}

const participate = async (
  s: Setup,
  detail: TransactionDetail,
  message = detail.participationMessage!,
) =>
  send(s.app, "POST", `/api/transactions/${detail.id}/participations`, s.cookies.bob, {
    proof: { chain: "cardano", ...(await bob.signData(message)) },
  });

describe("open payment participation", SLOW, () => {
  it("records Cardano availability separately, fixes the group, and requires final witnesses", async () => {
    const s = await setup();
    await using _ = s.harness;
    const t = await treasury(s, { signers: ["alice", "bob", "eve"], threshold: 2 });
    const made = await openPayment(s, t);
    expect(made.phase).toBe("collecting_participants");
    expect((await readTx(s, made.id, s.cookies.bob)).myAction).toBe("participate");
    expect((await buildAs(s, made.id)).json().code).toBe("PARTICIPANTS_MISSING");
    const joined = await participate(s, made);
    expect(joined.statusCode, joined.body).toBe(200);
    expect(joined.json().participation).toEqual({ collected: 2, required: 2 });
    expect(joined.json().approvals).toEqual({ collected: 0, required: 2 });
    expect(joined.json().phase).toBe("ready_to_build");
    expect(
      (
        await approve(s, made.id, s.cookies.eve, ethereumWalletSign(EVE_KEY, made.approvalMessage!))
      ).json().code,
    ).toBe("GROUP_COMPLETE");
    const built = (await buildAs(s, made.id)).json() as TransactionDetail;
    expect(built.built?.requiredKeys).toEqual(expect.arrayContaining([alice.keyHash, bob.keyHash]));
    const first = await witness(s, made.id, s.cookies.alice, MNEMONIC_A, built.built!.cbor);
    expect(first.json().status).toBe("awaiting_signatures");
    const second = await witness(s, made.id, s.cookies.bob, MNEMONIC_B, built.built!.cbor);
    expect(second.statusCode, second.body).toBe(200);
    expect(second.json().status).toBe("submitted");
    expect(second.json().txHash).toBe(built.txHash);
  });

  it("takes the first verified response when Cardano and Ethereum arrive together", async () => {
    const s = await setup();
    await using _ = s.harness;
    const t = await treasury(s, { signers: ["alice", "bob", "eve"], threshold: 2 });
    const made = await openPayment(s, t);
    const responses = await Promise.all([
      participate(s, made),
      approve(s, made.id, s.cookies.eve, ethereumWalletSign(EVE_KEY, made.approvalMessage!)),
    ]);
    expect(responses.map((res) => res.statusCode).sort()).toEqual([200, 409]);
    const current = await readTx(s, made.id);
    expect(current.participants).toHaveLength(2);
    expect(current.participation?.collected).toBe(2);
    expect(current.phase).toBe("ready_to_build");
  });

  it("rejects replayed participation proofs and ignores availability for the signature tally", async () => {
    const s = await setup();
    await using _ = s.harness;
    const t = await treasury(s, { funds: [20n * ADA, 20n * ADA] });
    const first = await openPayment(s, t);
    const second = await openPayment(s, t);
    const replay = await participate(s, second, first.participationMessage!);
    expect(replay.statusCode).toBe(400);
    expect(replay.json().code).toBe("INVALID_APPROVAL");
    expect((await readTx(s, second.id)).participation?.collected).toBe(1);
    const wrong = await send(
      s.app,
      "POST",
      `/api/transactions/${first.id}/participations`,
      s.cookies.dan,
      { proof: { chain: "cardano", ...(await dan.signData(first.participationMessage!)) } },
    );
    expect(wrong.statusCode).toBe(403);
  });

  it("makes threshold one immediately ready and binds the approval mode to review", async () => {
    const s = await setup();
    await using _ = s.harness;
    const t = await treasury(s, { threshold: 1 });
    const body = { kind: "spend", approvalMode: "open", request: payment(2n * ADA) };
    const reviewed = await preview(s, t, s.cookies.alice, body);
    const stale = await send(s.app, "POST", `/api/accounts/${t.id}/transactions`, s.cookies.alice, {
      ...body,
      approvalMode: "selected",
      approverMemberIds: [s.ids.alice],
      previewHash: reviewed.json().previewHash,
    });
    expect(stale.json().code).toBe("PREVIEW_STALE");
    const made = await openPayment(s, t);
    expect(made.phase).toBe("ready_to_build");
    expect(made.approvals.collected).toBe(0);
    expect((await participate(s, made, "late response")).statusCode).toBe(409);
  });

  it("previews and executes a bundle, and normalizes legacy summaries", async () => {
    const s = await setup();
    await using _ = s.harness;
    const t = await treasury(s, { threshold: 1 });
    const token = "ab".repeat(28) + "544f4b";
    t.fundUtxos[0]!.output.amount.push({ unit: token, quantity: "100" });
    const assets = [
      { unit: "lovelace", quantity: "3000000" },
      { unit: token, quantity: "7" },
    ];
    const made = await openPayment(s, t, { recipient: bob.address, assets });
    expect(made.summary).toMatchObject({ assets, accompanyingLovelace: "0" });
    const built = await buildAs(s, made.id);
    expect(built.statusCode, built.body).toBe(200);
    const final = await witness(s, made.id, s.cookies.alice, MNEMONIC_A, built.json().built.cbor);
    expect(final.json().status).toBe("submitted");
  });
});

describe("personal actions and organization overview", SLOW, () => {
  it("keeps exact per-treasury counts across pages and removes completed participation actions", async () => {
    const s = await setup();
    await using _ = s.harness;
    const first = await treasury(s, { signers: ["alice", "bob"], funds: [20n * ADA] });
    const second = await treasury(s, { signers: ["alice", "bob"] });
    // Distinct out refs across accounts, as on chain.
    second.fundUtxos.forEach((one) => {
      one.input.txHash = "e2".repeat(32);
    });
    const a = await openPayment(s, first);
    await openPayment(s, second);
    const feed = await send(s.app, "GET", "/api/me/transaction-actions?limit=1", s.cookies.bob);
    expect(feed.statusCode, feed.body).toBe(200);
    expect(feed.json().total).toBe(2);
    expect(feed.json().items).toHaveLength(1);
    expect(feed.json().nextOffset).toBe(1);
    expect(feed.json().byAccount).toHaveLength(2);
    expect(feed.json().items[0].wallet).toMatchObject({
      chain: "cardano",
      address: bob.address,
      key: bob.keyHash,
    });
    const scoped = await send(
      s.app,
      "GET",
      `/api/me/transaction-actions?accountId=${first.id}`,
      s.cookies.bob,
    );
    expect(scoped.json().total).toBe(2);
    expect(
      scoped.json().items.map((one: { transaction: { id: string } }) => one.transaction.id),
    ).toEqual([a.id]);
    expect((await participate(s, a)).statusCode).toBe(200);
    expect(
      (await send(s.app, "GET", "/api/me/transaction-actions", s.cookies.bob)).json().total,
    ).toBe(1);
    const aliceFeed = await send(s.app, "GET", "/api/me/transaction-actions", s.cookies.alice);
    expect(aliceFeed.json().items[0].transaction.myAction).toBe("build");
    expect(
      (await send(s.app, "GET", "/api/me/transaction-actions", s.cookies.outsider)).json().total,
    ).toBe(0);
    expect((await send(s.app, "GET", "/api/me/transaction-actions")).statusCode).toBe(401);
  });

  it("shows actions from every organization, without duplicating linked wallets", async () => {
    const s = await setup();
    await using _ = s.harness;
    const one = await treasury(s, { signers: ["alice"], threshold: 1 });
    await openPayment(s, one);
    const firstOrg = s.org.id;
    const secondOrg = await send(s.app, "POST", "/api/organizations", s.cookies.alice, {
      name: "Second organization",
      displayName: "Alice",
      signerWallet: { chain: "cardano", key: alice.keyHash },
    });
    s.org = secondOrg.json();
    const [me] = await s.db.select().from(members).where(eq(members.organizationId, s.org.id));
    s.ids.alice = me!.id;
    const two = await treasury(s, { signers: ["alice"], threshold: 1 });
    two.fundUtxos.forEach((one) => {
      one.input.txHash = "e3".repeat(32);
    });
    await openPayment(s, two);
    const [wallet] = await s.db
      .select()
      .from(userWallets)
      .where(eq(userWallets.key, alice.keyHash));
    await s.db.insert(userWallets).values({
      userId: wallet!.userId,
      chain: "ethereum",
      address: "0x" + "12".repeat(20),
      key: "12".repeat(33),
    });
    const feed = await send(s.app, "GET", "/api/me/transaction-actions?limit=1", s.cookies.alice);
    expect(feed.json().total).toBe(2);
    expect(
      feed
        .json()
        .byOrganization.map((one: { organizationId: string }) => one.organizationId)
        .sort(),
    ).toEqual([firstOrg, s.org.id].sort());
  });

  it("groups confirmations by UTC date, fills empty days and enforces roles", async () => {
    const s = await setup();
    await using _ = s.harness;
    const t = await treasury(s, { threshold: 1 });
    const made = await openPayment(s, t);
    const built = (await buildAs(s, made.id)).json() as TransactionDetail;
    await witness(s, made.id, s.cookies.alice, MNEMONIC_A, built.built!.cbor);
    const { transactions } = await import("../src/db/schema.ts");
    const stamp = new Date("2026-12-10T23:30:00Z");
    await s.db
      .update(transactions)
      .set({ status: "confirmed", confirmedAt: stamp })
      .where(eq(transactions.id, made.id));
    const { organizationOverview } = await import("../src/organizations/overview.ts");
    const [me] = await s.db.select().from(members).where(eq(members.id, s.ids.alice));
    const overview = await organizationOverview(
      s.db,
      s.org.id,
      me!.userId!,
      new Date("2026-12-11T00:30:00Z"),
    );
    expect(overview.operations?.activity).toHaveLength(30);
    expect(overview.operations?.activity.at(-2)).toEqual({ date: "2026-12-10", count: 1 });
    expect(overview.operations?.activity.at(-1)).toEqual({ date: "2026-12-11", count: 0 });
    expect(overview.operations?.activeTreasuries).toBe(1);
    const res = await send(s.app, "GET", `/api/organizations/${s.org.id}/overview`, s.cookies.bob);
    expect(res.statusCode, res.body).toBe(200);
    await s.db
      .update(members)
      .set({ isSigner: false, signerType: null, signerKey: null })
      .where(eq(members.id, s.ids.bob));
    expect(
      (await send(s.app, "GET", `/api/organizations/${s.org.id}/overview`, s.cookies.bob)).json()
        .operations,
    ).toBeNull();
    expect(
      (await send(s.app, "GET", `/api/organizations/${s.org.id}/overview`, s.cookies.outsider))
        .statusCode,
    ).toBe(403);
  });

  it("matches the signer's wallet whatever the case of the stored key", async () => {
    const s = await setup();
    await using _ = s.harness;
    const t = await treasury(s, { signers: ["alice", "eve"], funds: [20n * ADA] });
    const made = await openPayment(s, t);
    await s.db
      .update(members)
      .set({ signerKey: s.keys.eve.toUpperCase() })
      .where(eq(members.id, s.ids.eve));
    const feed = await send(s.app, "GET", "/api/me/transaction-actions", s.cookies.eve);
    expect(feed.statusCode, feed.body).toBe(200);
    expect(feed.json().items.map((one: { transaction: { id: string } }) => one.transaction.id)).toEqual([
      made.id,
    ]);
    expect(feed.json().items[0].transaction.myAction).toBe("approve");
  });

  it("stops counting a proposal as pending once its deadline has passed", async () => {
    const s = await setup();
    await using _ = s.harness;
    const t = await treasury(s, { signers: ["alice", "bob"], funds: [20n * ADA] });
    const made = await openPayment(s, t);
    const { organizationOverview } = await import("../src/organizations/overview.ts");
    const { transactions } = await import("../src/db/schema.ts");
    const [me] = await s.db.select().from(members).where(eq(members.id, s.ids.alice));
    const pending = async () =>
      (await organizationOverview(s.db, s.org.id, me!.userId!)).operations?.pendingProposals;
    expect(await pending()).toBe(1);
    // Past its deadline but not yet reconciled: still `awaiting_approvals` in the table.
    await s.db
      .update(transactions)
      .set({ proposalExpiresAt: new Date(Date.now() - 60_000) })
      .where(eq(transactions.id, made.id));
    expect(await pending()).toBe(0);
  });
});
