import type { AddParticipation } from "@khoom/model";
import { verifyProof } from "@khoom/off-chain";
import { and, eq } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { accounts, transactionSignatures, transactions, userWallets } from "../db/schema.ts";
import { apiError } from "../errors.ts";
import { groupIsFull, isOpenProposal, isProposal, type ProposalIntent } from "./intents.ts";
import { requireTransaction, type TransactionRow } from "./service.ts";

/** Availability only. The selected Cardano key must still witness the final body. */
export const participationMessageOf = (row: TransactionRow, network: string) =>
  [
    "Khoom proposal participation",
    `Proposal: ${row.id}`,
    `Treasury: ${row.accountId}`,
    `Network: ${network}`,
    `Digest: ${row.digest}`,
    `Expires: ${row.proposalExpiresAt?.toISOString()}`,
    "I am available to sign the final transaction. This message does not move funds.",
  ].join("\n");

export async function addParticipation(
  db: Db,
  input: { transactionId: string; userId: string; body: AddParticipation },
  refresh: (row: TransactionRow) => Promise<TransactionRow>,
): Promise<TransactionRow> {
  const { transaction, member } = await requireTransaction(db, input.transactionId, input.userId);
  if (!member)
    throw apiError(403, "APPROVAL_NOT_A_SIGNER", "Only a treasury member can participate.");
  await refresh(transaction);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(transactions)
      .where(eq(transactions.id, transaction.id))
      .for("update");
    if (!row || !isProposal(row.kind))
      throw apiError(404, "TRANSACTION_NOT_FOUND", "There is no such proposal.");
    const intent = row.intent as ProposalIntent;
    if (
      !isOpenProposal(intent) ||
      row.status !== "awaiting_approvals" ||
      row.unsignedCbor ||
      !row.proposalExpiresAt ||
      row.proposalExpiresAt.getTime() <= Date.now()
    ) {
      throw apiError(409, "TRANSACTION_CLOSED", "This proposal no longer accepts participants.");
    }
    const index = intent.settingsSnapshot.signers.findIndex((one) => one.memberId === member.id);
    const signer = intent.settingsSnapshot.signers[index];
    if (!signer || signer.chain !== "cardano" || input.body.proof.chain !== "cardano") {
      throw apiError(
        403,
        "APPROVAL_NOT_A_SIGNER",
        "Only a Cardano signer of this treasury can confirm availability.",
      );
    }
    if (intent.participants.includes(index))
      throw apiError(409, "ALREADY_SIGNED", "Your participation is already recorded.");
    if (groupIsFull(intent))
      throw apiError(409, "GROUP_COMPLETE", "The approving group is already full.");
    const [wallet] = await tx
      .select()
      .from(userWallets)
      .where(
        and(
          eq(userWallets.userId, input.userId),
          eq(userWallets.chain, "cardano"),
          eq(userWallets.key, signer.key),
        ),
      );
    if (!wallet)
      throw apiError(
        403,
        "WALLET_MISMATCH",
        "Link the Cardano wallet listed for you in this treasury.",
      );
    const [account] = await tx.select().from(accounts).where(eq(accounts.id, row.accountId!));
    const message = participationMessageOf(row, account!.network);
    try {
      const verified = await verifyProof({
        message,
        address: wallet.address,
        proof: input.body.proof,
      });
      if (verified.key.toLowerCase() !== signer.key.toLowerCase())
        throw new Error("Wrong payment key");
    } catch {
      throw apiError(
        400,
        "INVALID_APPROVAL",
        "That proof is not your payment key's signature of this participation message.",
      );
    }
    await tx.insert(transactionSignatures).values({
      transactionId: row.id,
      userId: input.userId,
      memberId: member.id,
      kind: "cardano_intent",
      signature: JSON.stringify({ message, proof: input.body.proof }),
    });
    const [updated] = await tx
      .update(transactions)
      .set({
        intent: {
          ...intent,
          participants: [...intent.participants, index].sort((a, b) => a - b),
        },
      })
      .where(eq(transactions.id, row.id))
      .returning();
    return updated!;
  });
}
