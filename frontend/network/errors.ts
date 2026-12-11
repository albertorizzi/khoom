import { ApiError } from "@khoom/model";
import { Value } from "typebox/value";

/** Codes the dApp produces itself, when the API gives no answer to show. */
export const CLIENT_ERROR_CODES = ["NETWORK_ERROR", "REQUEST_TIMEOUT", "INVALID_RESPONSE"] as const;
export type ClientErrorCode = (typeof CLIENT_ERROR_CODES)[number];

/**
 * The only error the network layer throws. `code` is the API's `ApiError.code` or a
 * ClientErrorCode; `statusCode` is 0 when no HTTP answer arrived.
 */
export class ApiRequestError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: ClientErrorCode | (string & {}),
    message?: string,
    /** When asking again may succeed (`ApiError.retryAfter`), for a refusal that only lasts a while. */
    readonly retryAfter?: string,
    /** The lines of an uploaded file at fault (`ApiError.lines`), e.g. a drop's CSV. */
    readonly lines?: readonly number[],
  ) {
    super(message ?? code);
    this.name = "ApiRequestError";
  }

  /** No answer or a temporary failure: worth one more try. */
  get transient() {
    return this.statusCode === 0 || this.statusCode === 503;
  }
}

/** Reads the shared `ApiError` body of a failed response. */
export async function toApiRequestError(res: Response): Promise<ApiRequestError> {
  const body: unknown = await res.json().catch(() => null);
  return Value.Check(ApiError, body)
    ? new ApiRequestError(res.status, body.code, body.message, body.retryAfter, body.lines)
    : new ApiRequestError(res.status, "INVALID_RESPONSE");
}
