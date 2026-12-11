// How a transaction of the signing pipeline reads on screen, from what the API returns. Pure,
// so the polling rule and the reading of a refused witness are tested without a page.

import type { UnsignedTransaction } from "@khoom/model";
import { ApiRequestError } from "@/network/errors";

type Progress = Pick<UnsignedTransaction, "status" | "collected" | "threshold">;

/**
 * Every signature is in, but the submit could not reach Cardano: the API keeps the witnesses
 * and sends it again each time the transaction is read.
 */
export const isSending = (transaction: Progress) =>
  transaction.status === "awaiting_signatures" && transaction.collected >= transaction.threshold;

/** Whether reading the transaction again can change it: what is in flight is followed. */
export const awaitsOutcome = (transaction: Progress | undefined) =>
  transaction !== undefined && (transaction.status === "submitted" || isSending(transaction));

/**
 * The refusals of a witness that still leave it stored: the chain could not be reached (the
 * API retries on the next read) or this signer had already signed. The page reads the
 * transaction again instead of showing them.
 */
const WITNESS_KEPT = new Set(["CHAIN_UNAVAILABLE", "NOT_YET_VALID", "ALREADY_SIGNED"]);

export const witnessWasKept = (error: unknown) =>
  error instanceof ApiRequestError && WITNESS_KEPT.has(error.code);
