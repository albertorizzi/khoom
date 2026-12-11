import type { AddWitness, UnsignedTransaction } from "@khoom/model";
import { http } from "../http";

const BASE = "/api/transactions";

/** The pipeline every treasury transaction goes through: built unsigned, signed, submitted. */
export const transactionsApi = {
  get: (transactionId: string, signal?: AbortSignal) =>
    http.get<UnsignedTransaction>(`${BASE}/${transactionId}`, { signal }),

  /** A signer's witness set. Sending the same one twice is a 409, not a no-op. */
  addWitness: (transactionId: string, body: AddWitness) =>
    http.post<UnsignedTransaction>(`${BASE}/${transactionId}/witnesses`, body),
};
