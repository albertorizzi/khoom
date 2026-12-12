// Preparing a proposal's final transaction (R4 phase 3, plan §5.2): the original proposer sends
// their wallet, freshly read; the backend checks that the proposal is still what was approved
// (settings, inputs, external approvals), builds the transaction, checks the body, and stores it
// with the payer's consumed inputs reserved. Once stored, a body is never rebuilt: calling this
// again returns it. External approvals are frozen from then on.
import type { BuildTransaction, WalletContext } from "@khoom/model";
import { fromBech32, refKey } from "@khoom/off-chain";
import { eq, inArray } from "drizzle-orm";
import { chainGuard } from "../chain/errors.ts";
import type { Chain } from "../chain/provider.ts";
import { buildProposal, slotTime, walletUtxos } from "../chain/recipes/spend.ts";
import type { Db } from "../db/client.ts";
import { accounts, approvals, reservedUtxos, transactions } from "../db/schema.ts";
import { apiError } from "../errors.ts";
import {
  type BuildInfo,
  groupIsFull,
  isProposal,
  type ProposalIntent,
  refKeyOf,
} from "./intents.ts";
import { expireTransaction, reconcileTransaction } from "./reconcile.ts";
import {
  type DbOrTx,
  type Log,
  requiredSignersOf,
  requireTransaction,
  type TransactionRow,
} from "./service.ts";

export function isReservationConflict(error: unknown): boolean {
  type PgError = { code?: string; constraint?: string };
  const e = error as (PgError & { cause?: PgError }) | null;
  const pg = e?.code === "23505" ? e : e?.cause?.code === "23505" ? e.cause : undefined;
  return pg?.constraint === "reserved_utxos_pkey";
}

/**
 * The wallet as it may pay now: its UTxOs that another pending transaction will consume are left
 * out. Refused when its collateral is one of them, or when nothing is left.
 */
export async function freeWallet(db: DbOrTx, wallet: WalletContext): Promise<WalletContext> {
  const offered = walletUtxos(wallet.utxos);
  const collateral = walletUtxos(wallet.collateral);
  const refs = [...offered, ...collateral].map((u) => refKey(u.input));
  const held = new Set(
    refs.length === 0
      ? []
      : (
          await db
            .select({ utxo: reservedUtxos.utxo })
            .from(reservedUtxos)
            .where(inArray(reservedUtxos.utxo, refs))
        ).map((r) => r.utxo),
  );
  if (collateral.some((u) => held.has(refKey(u.input)))) {
    throw apiError(
      409,
      "PAYER_INPUT_RESERVED",
      "The wallet's collateral is spent by another pending transaction. Refresh the wallet.",
    );
  }
  const utxos = wallet.utxos.filter((_, i) => !held.has(refKey(offered[i]!.input)));
  if (utxos.length === 0) {
    throw apiError(
      422,
      "WALLET_TOO_POOR",
      "Every UTxO of this wallet is held by another pending transaction.",
    );
  }
  return { ...wallet, utxos };
}

export async function buildTransaction(
  db: Db,
  chain: Chain,
  input: { transactionId: string; userId: string; body: BuildTransaction; log?: Log },
): Promise<TransactionRow> {
  const { transaction } = await requireTransaction(db, input.transactionId, input.userId);
  if (!isProposal(transaction.kind))
    throw apiError(404, "TRANSACTION_NOT_FOUND", "There is no such proposal.");
  if (transaction.proposedBy !== input.userId) {
    throw apiError(
      403,
      "NOT_THE_PROPOSER",
      "Only the member who proposed it prepares this transaction.",
    );
  }
  const row = await reconcileTransaction(db, chain, transaction, input.log);
  if (row.unsignedCbor) return row;
  if (row.status !== "awaiting_approvals") {
    throw apiError(
      409,
      row.errorCode ?? "TRANSACTION_EXPIRED",
      row.error ?? "This proposal is no longer pending.",
    );
  }
  const intent = row.intent as ProposalIntent;
  if (!groupIsFull(intent))
    throw apiError(409, "PARTICIPANTS_MISSING", "The proposal is still waiting for participants.");

  const approved = await db.select().from(approvals).where(eq(approvals.transactionId, row.id));
  const byIndex = new Map(
    approved.filter((a) => a.digest === row.digest).map((a) => [a.signerIndex, a]),
  );
  const waiting = intent.participants.filter(
    (i) => intent.settingsSnapshot.signers[i]!.chain !== "cardano" && !byIndex.has(i),
  );
  if (waiting.length > 0) {
    throw apiError(
      409,
      "APPROVALS_MISSING",
      "Every selected Ethereum and Bitcoin signer must approve first.",
    );
  }

  const proposerKey = intent.settingsSnapshot.signers[intent.proposerIndex]!.key;
  const { wallet } = input.body;
  let payment: ReturnType<typeof fromBech32>["payment"];
  try {
    payment = fromBech32(wallet.changeAddress).payment;
  } catch {
    throw apiError(400, "INVALID_WALLET", "The wallet's change address cannot be read.");
  }
  if (payment.type !== "key" || payment.hash.toLowerCase() !== proposerKey) {
    throw apiError(
      400,
      "WALLET_MISMATCH",
      "Connect the Cardano wallet you sign with for this treasury: it pays the fee of this transaction.",
    );
  }

  const [account] = await db.select().from(accounts).where(eq(accounts.id, row.accountId!));
  if (!account) throw apiError(404, "ACCOUNT_NOT_FOUND", "There is no such treasury.");
  const utxos = await chainGuard(() => chain.utxosAt(account.address));
  const live = new Set(utxos.map((u) => refKey(u.input)));
  if (!live.has(refKeyOf(intent.settingsRef))) {
    await expireTransaction(db, row, "SETTINGS_CHANGED");
    throw apiError(
      409,
      "SETTINGS_CHANGED",
      "The treasury's settings changed after this was proposed.",
    );
  }
  // A reclaim's payroll UTxO sits at the payroll address: a claim confirmed since moved it.
  const payrollUtxo =
    intent.kind === "reclaim"
      ? (await chainGuard(() => chain.utxosAt(intent.payroll.address))).find(
          (u) => refKey(u.input) === refKeyOf(intent.payroll.ref),
        )
      : undefined;
  if (
    intent.inputs.some((i) => !live.has(refKeyOf(i))) ||
    (intent.kind === "reclaim" && !payrollUtxo)
  ) {
    await expireTransaction(db, row, "INPUTS_SPENT");
    throw apiError(
      409,
      "INPUTS_SPENT",
      "Funds this proposal would spend were spent by another transaction.",
    );
  }

  const payerWallet = await freeWallet(db, wallet);

  const built = await buildProposal(chain, {
    account,
    intent,
    utxos,
    approvals: [...byIndex.values()].map((a) => ({ index: a.signerIndex, signature: a.signature })),
    wallet: payerWallet,
    payrollUtxo,
  });
  const validUntil = await slotTime(chain, built.body.invalidHereafter);
  const build: BuildInfo = {
    fee: built.body.fee.toString(),
    payerInputs: built.body.payerInputs,
    invalidHereafter: built.body.invalidHereafter,
    accountKeys: built.accountKeys,
    missing: built.missing,
  };

  try {
    return await db.transaction(async (tx) => {
      const [locked] = await tx
        .select()
        .from(transactions)
        .where(eq(transactions.id, row.id))
        .for("update");
      // Another build was stored meanwhile, or the proposal ended: that answer stands.
      if (!locked || locked.status !== "awaiting_approvals" || locked.unsignedCbor)
        return locked ?? row;
      const [stored] = await tx
        .update(transactions)
        .set({
          status: "awaiting_signatures",
          unsignedCbor: built.unsignedCbor,
          builtRecord: built.record,
          txHash: built.txHash,
          requiredSigners: requiredSignersOf(built),
          build,
          validUntil,
        })
        .where(eq(transactions.id, row.id))
        .returning();
      if (build.payerInputs.length > 0) {
        await tx
          .insert(reservedUtxos)
          .values(build.payerInputs.map((utxo) => ({ utxo, transactionId: row.id })));
      }
      return stored ?? locked;
    });
  } catch (error) {
    if (!isReservationConflict(error)) throw error;
    throw apiError(
      409,
      "PAYER_INPUT_RESERVED",
      "A UTxO of your wallet was just taken by another pending transaction. Try again: the wallet is read afresh.",
    );
  }
}
