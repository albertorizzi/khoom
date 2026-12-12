// A treasury with employees and a payroll run, on the fake chain of `chain.ts`, shared by the
// payroll tests: Acme, whose admin Alice is the only signer of a 1-of-1 treasury, three employees
// paid 100 ADA a month, one paid in a token, one with no payout address. With `withEve`, Eve
// signs too with an Ethereum key, and the treasury is a 2-of-2.
import type { OrganizationSummary, TransactionDetail, TransactionPreview } from "@khoom/model";
import {
  accountSettingsData,
  cardanoTestWallet,
  fromBech32,
  payrollDatum,
  SETTINGS_TOKEN_NAME,
  serialiseHex,
  toBech32,
} from "@khoom/off-chain";
import type { UTxO } from "@meshsdk/core";
import { and, eq, sum } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { expect } from "vitest";
import {
  orderSigners,
  type StoredSettings,
  toAccountSettings,
} from "../../src/accounts/settings.ts";
import { accountFor } from "../../src/chain/recipes/account-create.ts";
import type { Db } from "../../src/db/client.ts";
import {
  accountMembers,
  accounts,
  members,
  payrollRemovedLeaves,
  payrolls,
  userWallets,
} from "../../src/db/schema.ts";
import { testApp } from "./app.ts";
import {
  type CardanoTestWallet,
  ethKey,
  ethPublicKeyOf,
  MNEMONIC_A,
  signInCardano,
  signInEthereum,
} from "./auth.ts";
import { fakeChain, testWallet } from "./chain.ts";

export const ADA = 1_000_000n;
export const SLOW = { timeout: 60_000 };
export const FEE_ADDRESS = toBech32(
  { payment: { type: "key", hash: "fe".repeat(28) }, stake: null },
  0,
);
export const TOKEN = `${"70".repeat(28)}55534443`;
export const wallet = (byte: string) =>
  toBech32({ payment: { type: "key", hash: byte.repeat(28) }, stake: null }, 0);
export const today = () => new Date().toISOString().slice(0, 10);

export const send = (
  app: FastifyInstance,
  method: "GET" | "POST" | "PATCH",
  url: string,
  cookie: string,
  payload?: object,
) => app.inject({ method, url, payload, headers: { cookie } });

/**
 * Acme: Alice (admin, Cardano signer, the treasury's only signer), three employees paid 100 ADA
 * a month, one paid in a token, one with no payout address. The treasury holds `funds`.
 */
/** Eve's Ethereum key, a signer of the treasury when `setup({ withEve: true })`. */
export const EVE_KEY = ethKey("55");

export async function setup({ funds = [2_000n * ADA], fee = true, withEve = false } = {}) {
  const alice = await cardanoTestWallet(MNEMONIC_A);
  const chain = fakeChain();
  const harness = await testApp({
    chain,
    fee: fee ? { address: FEE_ADDRESS, adaUsd: "0.50", usdTokens: { [TOKEN]: 6 } } : null,
  });
  const { app, db } = harness;
  const cookie = await signInCardano(app, alice);
  const created = await send(app, "POST", "/api/organizations", cookie, {
    name: "Acme",
    displayName: "Alice",
    signerWallet: { chain: "cardano", key: alice.keyHash },
  });
  expect(created.statusCode, created.body).toBe(200);
  const org = created.json() as OrganizationSummary;
  const [aliceMember] = await db.select().from(members).where(eq(members.organizationId, org.id));
  if (!aliceMember) throw new Error("no Alice");
  const employee = (
    name: string,
    address: string | null,
    unit = "lovelace",
    quantity = 100n * ADA,
  ) => ({
    organizationId: org.id,
    displayName: name,
    isEmployee: true,
    payoutAddress: address,
    salaryUnit: unit,
    salaryQuantity: quantity.toString(),
  });
  const staff = await db
    .insert(members)
    .values([
      employee("Ann", wallet("a1")),
      employee("Ben", wallet("b2")),
      employee("Cat", wallet("c3")),
      employee("Tok", wallet("d4"), TOKEN, 2_000_000_000n),
      employee("Nod", null),
    ])
    .returning();
  const ids = Object.fromEntries(staff.map((m) => [m.displayName, m.id])) as Record<string, string>;
  const eve = withEve ? await addEve(app, db, org.id) : null;

  const seed = { txHash: "5e".repeat(32), outputIndex: 1 };
  const made = accountFor(seed, 0);
  const stored: StoredSettings = {
    signers: orderSigners([
      { memberId: aliceMember.id, chain: "cardano", key: alice.keyHash },
      ...(eve ? [{ memberId: eve.memberId, chain: "ethereum" as const, key: eve.key }] : []),
    ]),
    threshold: eve ? 2 : 1,
    spendRules: [],
  };
  const [account] = await db
    .insert(accounts)
    .values({
      organizationId: org.id,
      name: "Treasury",
      parameters: { seed },
      settings: stored,
      scriptHash: made.scriptHash,
      address: made.bech32,
      network: "preprod",
      status: "active",
    })
    .returning();
  if (!account) throw new Error("no account");
  await db.insert(accountMembers).values(
    stored.signers.map((one, signerIndex) => ({
      accountId: account.id,
      memberId: one.memberId,
      signerIndex,
    })),
  );
  const settingsUtxo: UTxO = {
    input: { txHash: "cd".repeat(32), outputIndex: 0 },
    output: {
      address: made.bech32,
      amount: [
        { unit: "lovelace", quantity: (5n * ADA).toString() },
        { unit: made.scriptHash + SETTINGS_TOKEN_NAME, quantity: "1" },
      ],
      plutusData: serialiseHex(accountSettingsData(toAccountSettings(stored))),
    },
  };
  const fundUtxos: UTxO[] = funds.map((q, i) => ({
    input: { txHash: `f${i + 1}`.repeat(32), outputIndex: i },
    output: { address: made.bech32, amount: [{ unit: "lovelace", quantity: q.toString() }] },
  }));
  chain.utxos.set(made.bech32, [settingsUtxo, ...fundUtxos]);
  return {
    harness,
    app,
    db,
    chain,
    alice,
    cookie,
    org,
    ids,
    eve,
    account,
    settingsUtxo,
    fundUtxos,
  };
}

/** Eve: signed in with her Ethereum wallet, a member of Acme who signs with that key. */
async function addEve(app: FastifyInstance, db: Db, organizationId: string) {
  const cookie = await signInEthereum(app, EVE_KEY);
  const key = ethPublicKeyOf(EVE_KEY);
  const [wallet] = await db.select().from(userWallets).where(eq(userWallets.key, key));
  if (!wallet) throw new Error("no user for Eve");
  const [member] = await db
    .insert(members)
    .values({
      organizationId,
      userId: wallet.userId,
      displayName: "Eve",
      isSigner: true,
      signerType: "ethereum",
      signerKey: key,
    })
    .returning();
  if (!member) throw new Error("no Eve");
  return { cookie, key, memberId: member.id };
}

export type Setup = Awaited<ReturnType<typeof setup>>;

export const run = (
  s: Setup,
  over: Partial<{
    unit: string;
    firstPayday: string;
    months: number;
    memberIds: string[];
    label: string;
    feeUnit: string;
  }> = {},
) => ({
  unit: "lovelace",
  firstPayday: today(),
  months: 2,
  memberIds: [s.ids.Ann!, s.ids.Ben!, s.ids.Cat!],
  label: "Salaries",
  ...over,
});

export const preview = (s: Setup, request: object) =>
  send(s.app, "POST", `/api/accounts/${s.account.id}/transactions/preview`, s.cookie, {
    kind: "payroll_funding",
    request,
  });

export async function propose(s: Setup, request = run(s)) {
  const reviewed = await preview(s, request);
  expect(reviewed.statusCode, reviewed.body).toBe(200);
  const p = reviewed.json() as TransactionPreview;
  const res = await send(s.app, "POST", `/api/accounts/${s.account.id}/transactions`, s.cookie, {
    kind: "payroll_funding",
    request,
    approverMemberIds: p.participants.map((x) => x.memberId),
    previewHash: p.previewHash,
  });
  expect(res.statusCode, res.body).toBe(200);
  return { preview: p, detail: res.json() as TransactionDetail };
}

/**
 * Proposes, builds, signs and confirms a run: its payroll rows exist afterwards, and the chain
 * serves their UTxOs. Returns the funding transaction's hash.
 */
export async function fund(s: Setup, request = run(s)): Promise<string> {
  const { detail } = await propose(s, request);
  const payer = await testWallet(50_000_000n, MNEMONIC_A);
  const built = await send(s.app, "POST", `/api/transactions/${detail.id}/build`, s.cookie, {
    wallet: payer.context,
  });
  expect(built.statusCode, built.body).toBe(200);
  const cbor = (built.json() as TransactionDetail).built?.cbor as string;
  const signed = await send(s.app, "POST", `/api/transactions/${detail.id}/witnesses`, s.cookie, {
    witness: await payer.signTx(cbor),
  });
  expect(signed.statusCode, signed.body).toBe(200);
  const txHash = (signed.json() as TransactionDetail).txHash as string;
  s.chain.statuses.set(txHash, "valid");
  const done = await send(s.app, "GET", `/api/transactions/${detail.id}`, s.cookie);
  expect((done.json() as TransactionDetail).status).toBe("confirmed");
  await syncPayrolls(s);
  return txHash;
}

/**
 * Puts on the fake chain the live UTxO of every open payroll, as the database records it: the
 * value locked minus what was claimed, the datum with the current root.
 */
export async function syncPayrolls(s: Setup): Promise<void> {
  const rows = await s.db.select().from(payrolls);
  const byAddress = new Map<string, UTxO[]>();
  for (const p of rows) {
    if (!p.liveUtxo) continue;
    const [claimed] = await s.db
      .select({ total: sum(payrollRemovedLeaves.amount) })
      .from(payrollRemovedLeaves)
      .where(eq(payrollRemovedLeaves.payrollId, p.id));
    const unit = p.policyId === "" ? "lovelace" : p.policyId + p.assetName;
    const amount = (p.lockedValue as { unit: string; quantity: string }[]).map((a) => ({
      unit: a.unit,
      quantity: (
        BigInt(a.quantity) - (a.unit === unit ? BigInt(claimed?.total ?? 0) : 0n)
      ).toString(),
    }));
    const [txHash, index] = p.liveUtxo.split("#") as [string, string];
    const datum = payrollDatum(p.currentRoot, {
      policyId: p.policyId,
      assetName: p.assetName,
      claimAfter: p.claimAfter,
      owner: fromBech32(p.ownerAddress),
    });
    const list = byAddress.get(p.address) ?? [];
    list.push({
      input: { txHash, outputIndex: Number(index) },
      output: { address: p.address, amount, plutusData: serialiseHex(datum) },
    });
    byAddress.set(p.address, list);
  }
  for (const address of new Set(rows.map((r) => r.address))) {
    s.chain.utxos.set(address, byAddress.get(address) ?? []);
  }
}

/**
 * Signs an employee in with the wallet of `words` and links them to their member row, as
 * accepting an invitation would. Returns the session cookie and the wallet as the dApp has it.
 */
export async function employeeSession(s: Setup, name: string, words: string[]) {
  const signer = await cardanoTestWallet(words);
  const cookie = await signInCardano(s.app, signer);
  const [wallet] = await s.db
    .select({ userId: userWallets.userId })
    .from(userWallets)
    .where(and(eq(userWallets.chain, "cardano"), eq(userWallets.key, signer.keyHash)));
  if (!wallet) throw new Error(`${name} has no user`);
  await s.db
    .update(members)
    .set({ userId: wallet.userId })
    .where(and(eq(members.organizationId, s.org.id), eq(members.displayName, name)));
  return { cookie, userId: wallet.userId, wallet: await testWallet(50_000_000n, words) };
}
