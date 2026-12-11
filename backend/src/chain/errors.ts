// What a chain failure looks like to a client. Mesh's `TxError` carries a code, a part label and
// a message written for a developer; none of it may reach the dApp as is. `toChainError` maps the
// codes a route can meet to a `ChainError` (an `ApiError` body through the error handler) with
// one sentence for a person. Anything that is not a `TxError` is a bug of ours: it is returned
// untouched and ends as INTERNAL_ERROR.
import { TxError, type TxErrorOf } from "@meshsdk/core";

export type ChainErrorCode =
  | "CHAIN_NOT_CONFIGURED"
  | "CHAIN_UNAVAILABLE"
  | "INSUFFICIENT_FUNDS"
  | "INSUFFICIENT_COLLATERAL"
  | "OUTPUT_BELOW_MIN_COIN"
  | "SCRIPT_FAILED"
  | "UTXO_NOT_FOUND"
  | "TX_TOO_LARGE"
  | "WRONG_NETWORK"
  | "INVALID_WITNESS"
  | "MISSING_SIGNATURES"
  | "NOT_YET_VALID"
  | "TX_EXPIRED"
  | "TX_REJECTED"
  | "INVALID_TRANSACTION";

/**
 * A chain failure with a code the dApp can switch on and a message it can show. `statusCode`
 * and `code` make it an `ApiError` for the error handler, so a route lets it propagate.
 * `retryable` says the same request may pass later (the chain, not the transaction, failed).
 * `record` is set when a witness was accepted before the failure: store it, do not lose it.
 */
export class ChainError extends Error {
  override readonly name = "ChainError";
  readonly statusCode: number;
  readonly retryable: boolean;
  record?: string;

  constructor(
    readonly code: ChainErrorCode,
    message: string,
    options: { statusCode?: number; retryable?: boolean; cause?: unknown } = {},
  ) {
    super(message, { cause: options.cause });
    this.statusCode = options.statusCode ?? 422;
    this.retryable = options.retryable ?? false;
  }
}

type Mapping = readonly [
  ChainErrorCode,
  string,
  { statusCode?: number; retryable?: boolean } | undefined,
];

const UNAVAILABLE: Mapping = [
  "CHAIN_UNAVAILABLE",
  "The chain could not be reached. Try again in a moment.",
  { statusCode: 503, retryable: true },
];
const FAILED_SCRIPT: Mapping = [
  "SCRIPT_FAILED",
  "The contract refused this transaction: its rules are not met by what was asked.",
  undefined,
];
const INVALID_INPUT: Mapping = [
  "INVALID_TRANSACTION",
  "The transaction could not be built from this request.",
  undefined,
];

const BY_CODE: Record<string, Mapping> = {
  INSUFFICIENT_FUNDS: [
    "INSUFFICIENT_FUNDS",
    "The wallet does not hold enough funds for this transaction and its fee.",
    undefined,
  ],
  INSUFFICIENT_COLLATERAL: [
    "INSUFFICIENT_COLLATERAL",
    "The wallet has no collateral to put up: keep an ADA-only UTxO of at least 5 ADA.",
    undefined,
  ],
  OUTPUT_BELOW_MIN_COIN: [
    "OUTPUT_BELOW_MIN_COIN",
    "An output carries less ADA than the ledger requires for what it holds.",
    undefined,
  ],
  EVALUATION_FAILED: FAILED_SCRIPT,
  EXUNITS_TOO_LOW: FAILED_SCRIPT,
  EXUNITS_EXCEEDED: FAILED_SCRIPT,
  EVALUATION_NOT_CONVERGED: FAILED_SCRIPT,
  SCRIPT_FAILED: FAILED_SCRIPT,
  UTXO_NOT_FOUND: [
    "UTXO_NOT_FOUND",
    "An input of this transaction no longer exists: it was spent or has not been seen yet.",
    { statusCode: 409 },
  ],
  TX_TOO_LARGE: [
    "TX_TOO_LARGE",
    "The transaction is too large for the ledger. Split it into smaller ones.",
    undefined,
  ],
  VALUE_TOO_LARGE: [
    "TX_TOO_LARGE",
    "An output holds more than the ledger allows. Split it into smaller ones.",
    undefined,
  ],
  NETWORK_MISMATCH: [
    "WRONG_NETWORK",
    "An address or transaction belongs to another network than this API.",
    undefined,
  ],
  INVALID_WITNESS: [
    "INVALID_WITNESS",
    "That signature does not belong to this transaction.",
    { statusCode: 400 },
  ],
  MISSING_SIGNATURES: [
    "MISSING_SIGNATURES",
    "The transaction still needs signatures before it can be submitted.",
    { statusCode: 409 },
  ],
  NOT_YET_VALID: [
    "NOT_YET_VALID",
    "The transaction is not valid yet. Submit it later.",
    { statusCode: 409, retryable: true },
  ],
  EXPIRED: [
    "TX_EXPIRED",
    "The transaction expired before it was included. Build it again.",
    { statusCode: 409 },
  ],
  REJECTED: [
    "TX_REJECTED",
    "The network refused the transaction. Build it again from fresh data.",
    { statusCode: 409 },
  ],
  PROVIDER_FAILED: UNAVAILABLE,
  CANNOT_OBSERVE: UNAVAILABLE,
  CONFIRM_TIMEOUT: UNAVAILABLE,
  INVALID_OUT_REF: INVALID_INPUT,
  INVALID_ADDRESS: INVALID_INPUT,
  INVALID_VALUE: INVALID_INPUT,
  INVALID_COLLATERAL: INVALID_INPUT,
  INVALID_DATA: INVALID_INPUT,
  INVALID_SCRIPT: INVALID_INPUT,
  MISSING_PAYER: INVALID_INPUT,
};

/**
 * SUBMIT_FAILED says the outcome is unknown; `details.reason` says why. A ledger refusal
 * ("refused") is not an outage: the same bytes will not pass, so it is not retryable and not a 5xx.
 * A provider that refuses our credentials ("unauthorized") will not take the request again until
 * the key is fixed, so it is not retryable either; but it says nothing about the transaction,
 * and the pipeline keeps a transaction it could not send this way (CHAIN_UNAVAILABLE).
 */
function fromSubmitFailure(error: TxErrorOf<"SUBMIT_FAILED">) {
  const reason = error.details?.reason;
  if (reason === "refused") {
    const [code, message, options] = BY_CODE.REJECTED as Mapping;
    return new ChainError(code, message, { ...options, retryable: false, cause: error });
  }
  if (reason === "unauthorized") {
    return new ChainError(
      "CHAIN_UNAVAILABLE",
      "The chain provider is not reachable with our credentials.",
      {
        statusCode: 503,
        retryable: false,
        cause: error,
      },
    );
  }
  const [code, message, options] = UNAVAILABLE;
  return new ChainError(code, message, { ...options, retryable: true, cause: error });
}

/**
 * Turns what Mesh threw into a `ChainError`. A `TxError` code with no entry above is still a
 * transaction that could not be made, so it becomes INVALID_TRANSACTION; whatever is not a
 * `TxError` is returned as it is.
 */
export function toChainError(error: unknown): unknown {
  if (error instanceof ChainError) return error;
  if (!TxError.is(error)) return error;
  if (TxError.is(error, "SUBMIT_FAILED")) return fromSubmitFailure(error);
  const [code, message, options] = BY_CODE[error.code] ?? INVALID_INPUT;
  return new ChainError(code, message, {
    ...options,
    retryable: options?.retryable ?? false,
    cause: error,
  });
}

/** Runs `fn`, rethrowing a Mesh failure as a `ChainError`. For recipes that make parts. */
export async function chainGuard<T>(fn: () => Promise<T> | T): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    throw toChainError(error);
  }
}
