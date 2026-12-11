// Claims of a reward drop (REWARDS-PLAN R3): a recipient who is no member of the organization
// signs in with a wallet of the leaf's payment key, sees the drop's tranches next to any salary,
// and claims one from their wallet; the claim is theirs to see and sign. A stranger's wallet
// gets nothing. Same treasury and fake chain as the payroll tests.
import type { MyClaim, TransactionDetail, TransactionPreview } from "@khoom/model";
import { cardanoTestWallet } from "@khoom/off-chain";
import { deserializeTx } from "@meshsdk/core-cst";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { payrollRemovedLeaves, payrolls } from "../src/db/schema.ts";
import { MNEMONIC_A, signInCardano } from "./helpers/auth.ts";
import { testWallet } from "./helpers/chain.ts";
import {
  ADA,
  type Setup,
  SLOW,
  send,
  setup,
  syncPayrolls,
  today,
  wallet,
} from "./helpers/payroll.ts";

const DAN_WORDS =
  "legal winner thank year wave sausage worth useful legal winner thank yellow".split(" ");
const EVE_WORDS =
  "letter advice cage absurd amount doctor acoustic avoid letter advice cage above".split(" ");

/** A recipient signed in with the wallet of `words`: no member of Acme. */
async function recipient(s: Setup, words: string[]) {
  const signer = await cardanoTestWallet(words);
  const cookie = await signInCardano(s.app, signer);
  return { cookie, address: signer.address, wallet: await testWallet(50_000_000n, words) };
}

/** A drop of two monthly unlocks from today, to Dan and a stranger's address, confirmed. */
async function funded() {
  const s = await setup();
  const dan = await recipient(s, DAN_WORDS);
  const request = {
    unit: "lovelace",
    csv: `${dan.address},20\n${wallet("e5")},10`,
    schedule: { firstUnlock: today(), unlocks: 2, everyMonths: 1 },
    label: "Contributors",
  };
  const reviewed = await send(
    s.app,
    "POST",
    `/api/accounts/${s.account.id}/transactions/preview`,
    s.cookie,
    { kind: "reward_funding", request },
  );
  expect(reviewed.statusCode, reviewed.body).toBe(200);
  const p = reviewed.json() as TransactionPreview;
  const created = await send(
    s.app,
    "POST",
    `/api/accounts/${s.account.id}/transactions`,
    s.cookie,
    {
      kind: "reward_funding",
      request,
      approverMemberIds: p.participants.map((x) => x.memberId),
      previewHash: p.previewHash,
    },
  );
  const detail = created.json() as TransactionDetail;
  const payer = await testWallet(50_000_000n, MNEMONIC_A);
  const built = await send(s.app, "POST", `/api/transactions/${detail.id}/build`, s.cookie, {
    wallet: payer.context,
  });
  const cbor = (built.json() as TransactionDetail).built?.cbor as string;
  const signed = await send(s.app, "POST", `/api/transactions/${detail.id}/witnesses`, s.cookie, {
    witness: await payer.signTx(cbor),
  });
  const txHash = (signed.json() as TransactionDetail).txHash as string;
  s.chain.statuses.set(txHash, "valid");
  await send(s.app, "GET", `/api/transactions/${detail.id}`, s.cookie);
  await syncPayrolls(s);
  return { s, dan, now: `${txHash}#0`, later: `${txHash}#1` };
}

const claims = async (s: Setup, cookie: string) => {
  const res = await send(s.app, "GET", "/api/me/claims", cookie);
  expect(res.statusCode, res.body).toBe(200);
  return res.json() as MyClaim[];
};

describe("claiming a reward", SLOW, () => {
  it("is open to the wallet of the leaf, with no membership, and pays the leaf", async () => {
    const { s, dan, now, later } = await funded();
    await using _ = s.harness;

    const mine = await claims(s, dan.cookie);
    expect(mine.map((c) => [c.payrollId, c.source, c.state, c.amount])).toEqual([
      [later, "reward", "upcoming", (10n * ADA).toString()],
      [now, "reward", "claimable", (10n * ADA).toString()],
    ]);
    expect(mine[0]).toMatchObject({ label: "Contributors", organization: { name: "Acme" } });
    expect(mine[0]!.dropId).not.toBeNull();

    const early = await send(
      s.app,
      "POST",
      `/api/payrolls/${encodeURIComponent(later)}/claims`,
      dan.cookie,
      { wallet: dan.wallet.context },
    );
    expect(early.json()).toMatchObject({ code: "NOT_YET_CLAIMABLE" });

    const res = await send(
      s.app,
      "POST",
      `/api/payrolls/${encodeURIComponent(now)}/claims`,
      dan.cookie,
      {
        wallet: dan.wallet.context,
      },
    );
    expect(res.statusCode, res.body).toBe(200);
    const detail = res.json() as TransactionDetail;
    expect(detail).toMatchObject({
      kind: "claim",
      status: "awaiting_signatures",
      myAction: "sign",
    });
    const actions = await send(s.app, "GET", "/api/me/transaction-actions", dan.cookie);
    expect(actions.statusCode, actions.body).toBe(200);
    expect(actions.json().total).toBe(1);
    expect(actions.json().items[0]).toMatchObject({
      claimSource: "reward",
      transaction: { id: detail.id, myAction: "sign" },
      wallet: { address: dan.address },
    });
    const payout = deserializeTx(detail.built!.cbor).body().outputs()[0]!;
    expect(payout.address().toBech32()).toBe(dan.address);
    expect(payout.amount().coin()).toBe(10n * ADA);

    // The claimant reads and signs their claim though they are no member.
    const read = await send(s.app, "GET", `/api/transactions/${detail.id}`, dan.cookie);
    expect(read.statusCode, read.body).toBe(200);
    const signed = await send(
      s.app,
      "POST",
      `/api/transactions/${detail.id}/witnesses`,
      dan.cookie,
      {
        witness: await dan.wallet.signTx(detail.built!.cbor),
      },
    );
    expect(signed.statusCode, signed.body).toBe(200);
    s.chain.statuses.set(detail.txHash as string, "valid");
    const done = await send(s.app, "GET", `/api/transactions/${detail.id}`, dan.cookie);
    expect((done.json() as TransactionDetail).status).toBe("confirmed");

    const removed = await s.db
      .select()
      .from(payrollRemovedLeaves)
      .where(eq(payrollRemovedLeaves.payrollId, now));
    expect(removed).toHaveLength(1);
    const [row] = await s.db.select().from(payrolls).where(eq(payrolls.id, now));
    expect(row).toMatchObject({ status: "open", liveUtxo: `${detail.txHash}#1` });
    await syncPayrolls(s);
    const after = await claims(s, dan.cookie);
    expect(after.find((c) => c.payrollId === now)?.state).toBe("claimed");

    // The treasury's admin, who is no recipient, sees the claim as an admin of Acme.
    const admin = await send(s.app, "GET", `/api/transactions/${detail.id}`, s.cookie);
    expect(admin.statusCode).toBe(200);
  });

  it("is refused to a wallet the drop does not pay, which sees no reward", async () => {
    const { s, now } = await funded();
    await using _ = s.harness;
    const eve = await recipient(s, EVE_WORDS);
    expect(await claims(s, eve.cookie)).toEqual([]);
    const res = await send(
      s.app,
      "POST",
      `/api/payrolls/${encodeURIComponent(now)}/claims`,
      eve.cookie,
      {
        wallet: eve.wallet.context,
      },
    );
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ code: "NOT_A_BENEFICIARY" });
    // Alice, the admin, is a member but no recipient: no reward of hers either.
    expect((await claims(s, s.cookie)).filter((c) => c.source === "reward")).toEqual([]);
  });
});
