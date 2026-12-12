// A Minswap V2 swap through the API (spec/swap.md): the pool read from the chain, the quote, the
// order as the first approved output, and the whole proposal built, signed and confirmed like any
// treasury spend. Same treasury and fake chain as the payroll tests.
import type { SwapQuote, SwapSummary, TransactionDetail, TransactionPreview } from "@khoom/model";
import { deserialiseHex, MINSWAP_V2_PREPROD, quoteSwap, readPool } from "@khoom/off-chain";
import type { UTxO } from "@meshsdk/core";
import { describe, expect, it } from "vitest";
import { MNEMONIC_A } from "./helpers/auth.ts";
import { testWallet } from "./helpers/chain.ts";
import { ADA, type Setup, SLOW, send, setup } from "./helpers/payroll.ts";

// The ADA / tUSDM pool on preprod, as read on 12 Dec 2026.
const TUSDM = "11c93226aabf1e9157620857d9ac013ba111680bd837f62a7ca902140014df10745553444d";
const TUSDM_LP = "9e31ea789e7067d3ea0b557c6b088a896d21e4d88054d7c191d8cd06a8ea8398";
const POOL_DATUM =
  "d8799fd8799fd87a9f581cfb39ea6bb975ea6de4a2c51572234dc584c89beccc09a49934389e51ffffd8799f4040ffd8799f581c11c93226aabf1e9157620857d9ac013ba111680bd837f62a7ca90214490014df10745553444dff1b000000465c84f42c1b000000592c8602a21b0000003787ea63a8181e181ed8799f190682ffd87980ff";
const ORDER_ADDRESS = "addr_test1wrdf2f2x8pq3wwk3yv936ksmt59rz94mm66yzge8zj9pk7s0kjph3";

const pool: UTxO = {
  input: {
    txHash: "0c72ff610689ec3ebb6bcb78711ec06d21039aecd49970750aeaf7ba9f99ace8",
    outputIndex: 1,
  },
  output: {
    address: MINSWAP_V2_PREPROD.poolAddress,
    amount: [
      { unit: "lovelace", quantity: "383003972684" },
      { unit: TUSDM, quantity: "238503486376" },
      { unit: MINSWAP_V2_PREPROD.lpPolicyId + MINSWAP_V2_PREPROD.poolAuthAssetName, quantity: "1" },
      { unit: MINSWAP_V2_PREPROD.lpPolicyId + TUSDM_LP, quantity: "9223371734654847965" },
    ],
    plutusData: POOL_DATUM,
  },
};

const buy = (amountIn = 100n * ADA, slippageBps = 100) => ({
  unitIn: "lovelace",
  unitOut: TUSDM,
  amountIn: amountIn.toString(),
  slippageBps,
  purpose: "Stablecoins for salaries",
});

const preview = (s: Setup, request: object) =>
  send(s.app, "POST", `/api/accounts/${s.account.id}/transactions/preview`, s.cookie, {
    kind: "swap",
    request,
  });

async function withPool() {
  const s = await setup();
  s.chain.utxos.set(MINSWAP_V2_PREPROD.poolAddress, [pool]);
  return s;
}

describe("previewing a swap", SLOW, () => {
  it("prices the order with the pool and pays it first, the change back to the treasury", async () => {
    const s = await withPool();
    await using _ = s.harness;
    const res = await preview(s, buy());
    expect(res.statusCode, res.body).toBe(200);
    const p = res.json() as TransactionPreview;
    expect(p.kind).toBe("swap");
    const summary = p.summary as SwapSummary;
    const quote = quoteSwap(readPool(pool)!, "lovelace", 100n * ADA, 100);
    expect(summary).toMatchObject({
      kind: "swap",
      dex: "minswap_v2",
      pool: pool.input,
      unitIn: "lovelace",
      unitOut: TUSDM,
      amountIn: (100n * ADA).toString(),
      expectedOut: quote.expectedOut.toString(),
      minimumReceive: quote.minimumReceive.toString(),
      slippageBps: 100,
      poolFeeBps: 30,
      batcherFee: "2000000",
      deposit: "2000000",
      orderAddress: ORDER_ADDRESS,
      purpose: "Stablecoins for salaries",
    });
    const [order, change] = p.outputs;
    expect(order).toMatchObject({
      address: ORDER_ADDRESS,
      assets: [{ unit: "lovelace", quantity: (104n * ADA).toString() }],
      toTreasury: false,
    });
    expect(order!.datum).not.toBeNull();
    expect(deserialiseHex(order!.datum!)).toMatchObject({ constr: 0 });
    expect(change).toMatchObject({ address: s.account.address, toTreasury: true });
  });

  it("refuses a pair with no pool, a token for a token and a bad slippage", async () => {
    const s = await setup();
    await using _ = s.harness;
    const noPool = await preview(s, buy());
    expect(noPool.statusCode).toBe(422);
    expect(noPool.json().code).toBe("NO_POOL");
    const tokens = await preview(s, {
      ...buy(),
      unitIn: TUSDM,
      unitOut: `${"70".repeat(28)}55534443`,
    });
    expect(tokens.json().code).toBe("INVALID_SWAP");
    const slippage = await preview(s, buy(100n * ADA, 5_000));
    expect(slippage.statusCode).toBe(400);
  });

  it("refuses a swap larger than the treasury", async () => {
    const s = await withPool();
    await using _ = s.harness;
    const res = await preview(s, buy(1_000_000n * ADA));
    expect(res.statusCode).toBe(422);
    expect(res.json().code).toBe("INSUFFICIENT_TREASURY_FUNDS");
  });
});

describe("an open swap", SLOW, () => {
  it("keeps the approval mode from review to the proposal", async () => {
    const s = await withPool();
    await using _ = s.harness;
    const body = { kind: "swap", approvalMode: "open", request: buy() };
    const reviewed = await send(
      s.app,
      "POST",
      `/api/accounts/${s.account.id}/transactions/preview`,
      s.cookie,
      body,
    );
    expect(reviewed.statusCode, reviewed.body).toBe(200);
    const p = reviewed.json() as TransactionPreview;
    expect(p.approvalMode).toBe("open");
    const created = await send(
      s.app,
      "POST",
      `/api/accounts/${s.account.id}/transactions`,
      s.cookie,
      {
        ...body,
        previewHash: p.previewHash,
      },
    );
    expect(created.statusCode, created.body).toBe(200);
    const detail = created.json() as TransactionDetail;
    expect(detail.approvalMode).toBe("open");
    // A 1-of-1: the proposer alone fills the group.
    expect(detail.phase).toBe("ready_to_build");
  });
});

const quoteUrl = (q: Record<string, string | number>) =>
  `/api/swaps/quote?${new URLSearchParams(Object.entries(q).map(([k, v]) => [k, String(v)]))}`;

describe("the live quote", SLOW, () => {
  it("prices both directions with the pool, as the review does", async () => {
    const s = await withPool();
    await using _ = s.harness;
    const { purpose: _purpose, ...query } = buy();
    const res = await send(s.app, "GET", quoteUrl(query), s.cookie);
    expect(res.statusCode, res.body).toBe(200);
    const quote = quoteSwap(readPool(pool)!, "lovelace", 100n * ADA, 100);
    expect(res.json() as SwapQuote).toMatchObject({
      pool: pool.input,
      unitIn: "lovelace",
      unitOut: TUSDM,
      amountIn: (100n * ADA).toString(),
      expectedOut: quote.expectedOut.toString(),
      minimumReceive: quote.minimumReceive.toString(),
      slippageBps: 100,
      poolFeeBps: 30,
      priceImpactBps: quote.priceImpactBps,
    });

    const sell = await send(
      s.app,
      "GET",
      quoteUrl({ unitIn: TUSDM, unitOut: "lovelace", amountIn: 50_000_000, slippageBps: 50 }),
      s.cookie,
    );
    expect(sell.statusCode, sell.body).toBe(200);
    const back = quoteSwap(readPool(pool)!, TUSDM, 50_000_000n, 50);
    expect((sell.json() as SwapQuote).expectedOut).toBe(back.expectedOut.toString());
    expect((sell.json() as SwapQuote).unitOut).toBe("lovelace");
  });

  it("answers with the review's errors, and only to a signed-in user", async () => {
    const s = await setup();
    await using _ = s.harness;
    const query = { unitIn: "lovelace", unitOut: TUSDM, amountIn: 100_000_000, slippageBps: 100 };
    const noPool = await send(s.app, "GET", quoteUrl(query), s.cookie);
    expect(noPool.statusCode).toBe(422);
    expect(noPool.json().code).toBe("NO_POOL");
    const tokens = await send(
      s.app,
      "GET",
      quoteUrl({ ...query, unitIn: TUSDM, unitOut: `${"70".repeat(28)}55534443` }),
      s.cookie,
    );
    expect(tokens.json().code).toBe("INVALID_SWAP");
    const slippage = await send(s.app, "GET", quoteUrl({ ...query, slippageBps: 5_000 }), s.cookie);
    expect(slippage.statusCode).toBe(400);
    const anonymous = await send(s.app, "GET", quoteUrl(query), "");
    expect(anonymous.statusCode).toBe(401);

    s.chain.utxos.set(MINSWAP_V2_PREPROD.poolAddress, [pool]);
    const dust = await send(s.app, "GET", quoteUrl({ ...query, amountIn: 1 }), s.cookie);
    expect(dust.statusCode).toBe(422);
    expect(dust.json().code).toBe("SWAP_TOO_SMALL");
  });
});

describe("a swap proposal", SLOW, () => {
  it("is published, built with the order output, signed and confirmed", async () => {
    const s = await withPool();
    await using _ = s.harness;
    const reviewed = await preview(s, buy());
    const p = reviewed.json() as TransactionPreview;
    const created = await send(
      s.app,
      "POST",
      `/api/accounts/${s.account.id}/transactions`,
      s.cookie,
      {
        kind: "swap",
        request: buy(),
        approverMemberIds: p.participants.map((x) => x.memberId),
        previewHash: p.previewHash,
      },
    );
    expect(created.statusCode, created.body).toBe(200);
    const detail = created.json() as TransactionDetail;
    expect(detail.kind).toBe("swap");
    expect((detail.summary as SwapSummary).minimumReceive).toBe(
      (p.summary as SwapSummary).minimumReceive,
    );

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
  });
});
