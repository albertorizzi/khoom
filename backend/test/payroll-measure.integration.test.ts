// What a year of salaries costs through the API (PAYROLL-PLAN P7, PROGRESS M5.10): a 1-of-1
// treasury created through the routes funds 12 months × 20 employees in one transaction, first
// in ADA, then in a test token minted on the devnet, each with the Khoom fee; then one employee
// of each run claims month 1 from their own wallet. For each transaction it prints the size of
// the signed transaction on chain, its fee and the execution units of its scripts, with its hash.
// The off-chain probe (`off-chain/test/payroll-probe.integration.test.ts`) measures the same
// shapes built straight from the builders; these are the numbers of what the backend builds.
//
// About a minute on the shared devnet, so not part of `just test`. Run it with
//
//   INDEXER_URL=http://localhost:38080/api/v1/ YACI_ADMIN_URL=http://localhost:10000 \
//     npm run measure:devnet -w backend
//
// (the URLs may also come from the root .env). Skipped unless PAYROLL_MEASURE is set.
import { randomBytes } from "node:crypto";
import type {
  CreatedAccount,
  OrganizationSummary,
  PayrollFundingSummary,
  TransactionDetail,
  TransactionPreview,
  TreasuryAccount,
  UnsignedTransaction,
} from "@khoom/model";
import { toBech32 } from "@khoom/off-chain";
import { mint, output } from "@meshsdk/core";
import { deserializeTx } from "@meshsdk/core-cst";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Chain, createChain } from "../src/chain/provider.ts";
import { members, transactions, userWallets } from "../src/db/schema.ts";
import type { FeeConfig } from "../src/payroll/fee.ts";
import { testApp } from "./helpers/app.ts";
import { signInCardano } from "./helpers/auth.ts";
import {
  ADA,
  devnetEnabled,
  devnetEnv,
  type FreshWallet,
  freshWallet,
  fundAddress,
  quantityOf,
  until,
  walletContextOf,
} from "./helpers/devnet.ts";

const enabled = devnetEnabled && !!devnetEnv.PAYROLL_MEASURE;
const TIMEOUT = 600_000;
const MONTHS = 12;
const EMPLOYEES = 20;
const TOKEN_NAME = Buffer.from("tUSD").toString("hex");
/** Ledger limits per transaction (protocol parameters of preprod and of the devnet). */
const MAX_TX_SIZE = 16_384;
const MAX_TX_MEM = 14_000_000;
const MAX_TX_STEPS = 10_000_000_000;

const randomAddress = () =>
  toBech32({ payment: { type: "key", hash: randomBytes(28).toString("hex") }, stake: null }, 0);

type Measure = {
  txHash: string;
  bytes: number;
  fee: bigint;
  mem: number;
  steps: number;
  outputs: number;
};

describe.skipIf(!enabled)(
  "payroll cost through the API (Yaci devnet)",
  { timeout: TIMEOUT },
  () => {
    let chain: Chain;
    let harness: Awaited<ReturnType<typeof testApp>>;
    let app: FastifyInstance;
    let alice: FreshWallet;
    let cookie: string;
    let org: OrganizationSummary;
    let aliceMemberId: string;
    let treasury: TreasuryAccount;
    let unit: string;
    const fee: FeeConfig = { address: randomAddress(), adaUsd: "0.45", usdTokens: {} };
    const report: Record<string, Measure> = {};

    const send = (method: "GET" | "POST", url: string, payload?: object, as = cookie) =>
      app.inject({ method, url, payload, headers: { cookie: as } });

    const statusOf = async (id: string, as = cookie) =>
      (await send("GET", `/api/transactions/${id}`, undefined, as)).json() as TransactionDetail;

    /** Follows a sent transaction to the chain. */
    async function landed(id: string, as = cookie) {
      const final = await until(
        `transaction ${id} to confirm`,
        () => statusOf(id, as),
        (t) => t.status !== "submitted",
      );
      expect(final.status, JSON.stringify(final.error)).toBe("confirmed");
      return final;
    }

    /**
     * The signed transaction the backend sent, as it stored it: its size, its fee, and the
     * execution units of its scripts.
     */
    async function measure(transactionId: string): Promise<Measure> {
      const [row] = await harness.db
        .select()
        .from(transactions)
        .where(eq(transactions.id, transactionId));
      if (!row?.builtRecord) throw new Error(`transaction ${transactionId} has no record`);
      const sent = await chain.builder.restore(JSON.parse(row.builtRecord));
      const core = deserializeTx(sent.tx).toCore();
      const redeemers = core.witness.redeemers ?? [];
      return {
        txHash: sent.txHash,
        bytes: sent.tx.length / 2,
        fee: core.body.fee,
        mem: redeemers.reduce((n, r) => n + Number(r.executionUnits.memory), 0),
        steps: redeemers.reduce((n, r) => n + Number(r.executionUnits.steps), 0),
        outputs: core.body.outputs.length,
      };
    }

    /** Alice signs and sends a transaction built by `chain.builder` from her wallet. */
    async function aliceSends(parts: Parameters<Chain["builder"]["build"]>[0]) {
      const ctx = await walletContextOf(chain, alice.address);
      const built = await chain.builder.build(parts, {
        payer: { changeAddress: ctx.changeAddress, utxos: ctx.utxos },
      });
      await built.addWitnesses(await alice.signTx(built.tx));
      await built.submit();
      await until(
        `transaction ${built.txHash}`,
        () => chain.confirm(built.txHash, alice.address),
        (yes) => yes,
      );
      return built;
    }

    /** An employee of the organization, with a payout address and a monthly salary. */
    const employee = (
      displayName: string,
      payoutAddress: string,
      salaryUnit: string,
      q: bigint,
    ) => ({
      organizationId: org.id,
      displayName,
      isEmployee: true,
      payoutAddress,
      salaryUnit,
      salaryQuantity: q.toString(),
    });

    /** Signs a wallet in and links its user to a member, as accepting an invitation does. */
    async function link(memberId: string, who: FreshWallet) {
      const memberCookie = await signInCardano(app, who);
      const [wallet] = await harness.db
        .select()
        .from(userWallets)
        .where(and(eq(userWallets.chain, "cardano"), eq(userWallets.key, who.keyHash)));
      if (!wallet) throw new Error("no wallet after sign-in");
      await harness.db
        .update(members)
        .set({ userId: wallet.userId })
        .where(eq(members.id, memberId));
      return memberCookie;
    }

    beforeAll(async () => {
      chain = await createChain({
        CARDANO_NETWORK: "preprod",
        DEMETER_API_KEY: "",
        INDEXER_URL: devnetEnv.INDEXER_URL ?? "",
        YACI_ADMIN_URL: devnetEnv.YACI_ADMIN_URL ?? "",
      });
      harness = await testApp({ chain, fee });
      app = harness.app;
      alice = await freshWallet();
      await fundAddress(chain, alice.address, 100);
      await fundAddress(chain, alice.address, 10);

      cookie = await signInCardano(app, alice);
      const created = await send("POST", "/api/organizations", {
        name: "Measure",
        displayName: "Alice",
        signerWallet: { chain: "cardano", key: alice.keyHash },
      });
      expect(created.statusCode, created.body).toBe(200);
      org = created.json() as OrganizationSummary;
      const [aliceMember] = await harness.db.select().from(members);
      if (!aliceMember) throw new Error("no Alice");
      aliceMemberId = aliceMember.id;

      // A 1-of-1 treasury, as in the off-chain probe: the approvals are M4's business.
      const createRes = await send("POST", `/api/organizations/${org.id}/accounts`, {
        signerMemberIds: [aliceMemberId],
        threshold: 1,
        stake: "self",
        name: "Payroll",
        wallet: await walletContextOf(chain, alice.address),
      });
      expect(createRes.statusCode, createRes.body).toBe(200);
      const { account, transaction } = createRes.json() as CreatedAccount;
      treasury = account;
      const signed = await send("POST", `/api/transactions/${transaction.id}/witnesses`, {
        witness: await alice.signTx(transaction.unsignedCbor),
      });
      expect(signed.statusCode, signed.body).toBe(200);
      await until(
        "the treasury creation",
        async () =>
          (await send("GET", `/api/transactions/${transaction.id}`)).json() as UnsignedTransaction,
        (t) => t.status !== "submitted",
      );

      // The deposits: ADA from the faucet, and tUSD minted by Alice's key, sent on to the treasury.
      await fundAddress(chain, treasury.address, 1_500);
      const minted = await aliceSends([
        mint.native({
          script: { type: "sig", keyHash: alice.keyHash },
          assets: { [TOKEN_NAME]: 1_000_000_000_000n },
        }),
      ]);
      const policyId = Object.keys(minted.prototype.body.mint ?? {})[0];
      if (!policyId) throw new Error("nothing minted");
      unit = policyId + TOKEN_NAME;
      await aliceSends([
        output({
          address: treasury.address,
          value: { lovelace: 3n * ADA, [unit]: 1_000_000_000_000n },
        }),
      ]);
      await until(
        "the tokens at the treasury",
        () => chain.utxosAt(treasury.address),
        (us) => quantityOf(us, unit) > 0n,
      );
      // The fee of a token run is in the token, priced at 1 USD a unit of six decimals.
      fee.usdTokens[unit] = 6;
    }, TIMEOUT);

    afterAll(async () => {
      await harness?.[Symbol.asyncDispose]();
    });

    /**
     * Twenty employees paid `salary` of `salaryUnit` a month: the first is `claimant`, paid to
     * their own wallet; the others are paid to addresses nobody uses.
     */
    async function staff(
      prefix: string,
      salaryUnit: string,
      salary: bigint,
      claimant: FreshWallet,
    ) {
      const rows = await harness.db
        .insert(members)
        .values(
          Array.from({ length: EMPLOYEES }, (_, i) =>
            employee(
              `${prefix}${String(i + 1).padStart(2, "0")}`,
              i === 0 ? claimant.address : randomAddress(),
              salaryUnit,
              salary,
            ),
          ),
        )
        .returning();
      return rows.map((r) => r.id);
    }

    /** Proposes, builds, signs and confirms a 12-month run; measures its transaction. */
    async function fundRun(label: string, runUnit: string, memberIds: string[]) {
      const request = {
        unit: runUnit,
        firstPayday: new Date().toISOString().slice(0, 10),
        months: MONTHS,
        memberIds,
        label,
      };
      const previewRes = await send("POST", `/api/accounts/${treasury.id}/transactions/preview`, {
        kind: "payroll_funding",
        request,
      });
      expect(previewRes.statusCode, previewRes.body).toBe(200);
      const reviewed = previewRes.json() as TransactionPreview;
      const summary = reviewed.summary as PayrollFundingSummary;
      expect(summary.paydays).toHaveLength(MONTHS);
      expect(summary.fee).not.toBeNull();
      const createRes = await send("POST", `/api/accounts/${treasury.id}/transactions`, {
        kind: "payroll_funding",
        request,
        approverMemberIds: [aliceMemberId],
        previewHash: reviewed.previewHash,
      });
      expect(createRes.statusCode, createRes.body).toBe(200);
      const proposal = createRes.json() as TransactionDetail;
      const builtRes = await send("POST", `/api/transactions/${proposal.id}/build`, {
        wallet: await walletContextOf(chain, alice.address),
      });
      expect(builtRes.statusCode, builtRes.body).toBe(200);
      const built = (builtRes.json() as TransactionDetail).built;
      if (!built) throw new Error("no built transaction");
      const signed = await send("POST", `/api/transactions/${proposal.id}/witnesses`, {
        witness: await alice.signTx(built.cbor),
      });
      expect(signed.statusCode, signed.body).toBe(200);
      const final = await landed(proposal.id);
      const txHash = final.txHash as string;
      // The next run reads the treasury again: wait until the indexer serves its change.
      await until(
        "the treasury's change",
        () => chain.utxosAt(treasury.address),
        (us) => us.some((u) => u.input.txHash === txHash),
      );
      report[`Funding, ${label}, ${MONTHS} × ${EMPLOYEES}`] = await measure(proposal.id);
      return txHash;
    }

    /** The claimant claims month 1 of a run from their wallet; measures the claim. */
    async function claimMonth1(
      label: string,
      fundingHash: string,
      claimant: FreshWallet,
      as: string,
    ) {
      const payrollId = `${fundingHash}#0`;
      const res = await send(
        "POST",
        `/api/payrolls/${encodeURIComponent(payrollId)}/claims`,
        { wallet: await walletContextOf(chain, claimant.address) },
        as,
      );
      expect(res.statusCode, res.body).toBe(200);
      const claim = res.json() as TransactionDetail;
      if (!claim.built) throw new Error("the claim was not built");
      const signed = await send(
        "POST",
        `/api/transactions/${claim.id}/witnesses`,
        { witness: await claimant.signTx(claim.built.cbor) },
        as,
      );
      expect(signed.statusCode, signed.body).toBe(200);
      await landed(claim.id, as);
      report[`Claim, ${label}, one leaf of ${EMPLOYEES}`] = await measure(claim.id);
    }

    it("funds a year for twenty employees in ADA, and one of them claims month 1", async () => {
      const claimant = await freshWallet();
      await fundAddress(chain, claimant.address, 20);
      const ids = await staff("A", "lovelace", 5n * ADA, claimant);
      const as = await link(ids[0] as string, claimant);
      const txHash = await fundRun("ADA", "lovelace", ids);
      await claimMonth1("ADA", txHash, claimant, as);
    });

    it("funds a year for twenty employees in a test token, and one of them claims month 1", async () => {
      const claimant = await freshWallet();
      await fundAddress(chain, claimant.address, 20);
      const ids = await staff("T", unit, 1_000_000n, claimant);
      const as = await link(ids[0] as string, claimant);
      const txHash = await fundRun("test token", unit, ids);
      await claimMonth1("test token", txHash, claimant, as);
    });

    it("stays within the ledger's limits, and reports", () => {
      const rows = Object.entries(report);
      expect(rows).toHaveLength(4);
      for (const [, m] of rows) {
        expect(m.bytes).toBeLessThanOrEqual(MAX_TX_SIZE);
        expect(m.mem).toBeLessThanOrEqual(MAX_TX_MEM);
        expect(m.steps).toBeLessThanOrEqual(MAX_TX_STEPS);
      }
      const ada = (lovelace: bigint) => (Number(lovelace) / 1e6).toFixed(6);
      const lines = rows.map(
        ([name, m]) =>
          `| ${name} | ${m.bytes.toLocaleString("en")} B | ${ada(m.fee)} ADA | ${(m.mem / 1e6).toFixed(2)} M / ${(m.steps / 1e9).toFixed(2)} G | ${m.outputs} | ${m.txHash} |`,
      );
      console.log(
        [
          "",
          "PAYROLL COST THROUGH THE API (devnet)",
          "| Transaction | Size | Fee | Execution units (mem / steps) | Outputs | Hash |",
          "|---|---:|---:|---:|---:|---|",
          ...lines,
        ].join("\n"),
      );
    });
  },
);
