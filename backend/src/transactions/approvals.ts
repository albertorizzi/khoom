// External approvals of a proposal (R4 phase 2): a selected Ethereum or Bitcoin signer signs the
// approval message (the digest as 64 uppercase hex characters) in their wallet. The key is
// recovered from the wallet's signature, normalised to the 64-byte low-S form the validator
// checks, verified against the digest and the selected signer's key, and stored in the working
// set (`approvals`) and as permanent evidence (`transaction_signatures`), together.
import {
  fromBitcoinWalletSignature,
  fromEthereumWalletSignature,
  hexToBytes,
  recoverBitcoinPublicKey,
  recoverEthereumPublicKey,
  verifyDigest,
} from "@khoom/off-chain";
import { and, eq } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { approvals, transactionSignatures, transactions, userWallets } from "../db/schema.ts";
import { apiError } from "../errors.ts";
import { groupIsFull, isOpenProposal, isProposal, type ProposalIntent } from "./intents.ts";
import { approvalMessageOf } from "./proposals.ts";
import { requireMember, requireTransaction, type TransactionRow } from "./service.ts";

/** The 64-byte signature of `message` by `key` on `chain`, or null when it is not theirs. */
export function normaliseApproval(
  chain: "ethereum" | "bitcoin",
  key: string,
  digest: string,
  message: string,
  signature: string,
): string | null {
  try {
    const recovered =
      chain === "ethereum"
        ? recoverEthereumPublicKey(message, signature)
        : recoverBitcoinPublicKey(message, signature);
    if (recovered.toLowerCase() !== key.toLowerCase()) return null;
    const rs =
      chain === "ethereum"
        ? fromEthereumWalletSignature(signature)
        : fromBitcoinWalletSignature(signature);
    return verifyDigest(chain, key, hexToBytes(digest), rs) ? rs : null;
  } catch {
    return null;
  }
}

/**
 * Adds the caller's approval to a proposal awaiting approvals. The caller must be a selected
 * external signer of it, signed in with the wallet of that key. Returns the row after.
 */
export async function addApproval(
  db: Db,
  input: { transactionId: string; userId: string; signature: string },
  refresh: (row: TransactionRow) => Promise<TransactionRow>,
): Promise<TransactionRow> {
  const found = await requireTransaction(db, input.transactionId, input.userId);
  const { transaction } = found;
  const member = requireMember(found.member);
  // Expiry and inputs spent elsewhere are settled first: an approval of a dead proposal is refused.
  const current = await refresh(transaction);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(transactions)
      .where(eq(transactions.id, current.id))
      .for("update");
    if (!row || !isProposal(row.kind))
      throw apiError(404, "TRANSACTION_NOT_FOUND", "There is no such proposal.");
    if (row.status !== "awaiting_approvals") {
      if (row.unsignedCbor) {
        throw apiError(
          409,
          "TRANSACTION_ALREADY_BUILT",
          "The transaction has already been prepared: it no longer takes approvals.",
        );
      }
      throw apiError(409, "TRANSACTION_EXPIRED", "This proposal no longer takes approvals.");
    }
    const intent = row.intent as ProposalIntent;
    if (isOpenProposal(intent) && groupIsFull(intent)) {
      throw apiError(409, "GROUP_COMPLETE", "The approving group is already full.");
    }
    const candidates = isOpenProposal(intent)
      ? intent.settingsSnapshot.signers.map((_, i) => i)
      : intent.participants;
    const index = candidates.find(
      (i) => intent.settingsSnapshot.signers[i]?.memberId === member.id,
    );
    const signer = index === undefined ? undefined : intent.settingsSnapshot.signers[index];
    if (index === undefined || !signer || signer.chain === "cardano") {
      throw apiError(
        403,
        "APPROVAL_NOT_A_SIGNER",
        "This proposal does not wait for an approval of yours. Cardano signers sign the transaction once it is prepared.",
      );
    }
    const [wallet] = await tx
      .select({ id: userWallets.id })
      .from(userWallets)
      .where(
        and(
          eq(userWallets.userId, input.userId),
          eq(userWallets.chain, signer.chain),
          eq(userWallets.key, signer.key),
        ),
      );
    if (!wallet) {
      throw apiError(
        403,
        "APPROVAL_NOT_A_SIGNER",
        "Sign in with the wallet that signs for this treasury to approve.",
      );
    }
    const [already] = await tx
      .select({ id: approvals.id })
      .from(approvals)
      .where(and(eq(approvals.transactionId, row.id), eq(approvals.signerIndex, index)));
    if (already) throw apiError(409, "ALREADY_SIGNED", "You have already approved this proposal.");

    const digest = row.digest!;
    const rs = normaliseApproval(
      signer.chain,
      signer.key,
      digest,
      approvalMessageOf(digest),
      input.signature,
    );
    if (!rs) {
      throw apiError(
        400,
        "INVALID_APPROVAL",
        "That signature is not your wallet's signature of this proposal's approval message.",
      );
    }
    await tx.insert(approvals).values({
      transactionId: row.id,
      accountId: row.accountId!,
      digest,
      signerIndex: index,
      chain: signer.chain,
      signature: rs,
      memberId: member.id,
      userId: input.userId,
    });
    await tx.insert(transactionSignatures).values({
      transactionId: row.id,
      userId: input.userId,
      memberId: member.id,
      kind: "external",
      signature: input.signature,
    });
    if (isOpenProposal(intent)) {
      const next = {
        ...intent,
        participants: [...intent.participants, index].sort((a, b) => a - b),
      };
      const [updated] = await tx
        .update(transactions)
        .set({ intent: next })
        .where(eq(transactions.id, row.id))
        .returning();
      return updated!;
    }
    return row;
  });
}
