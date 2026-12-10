import { API_URL } from "@/lib/env";
import { ApiRequestError, toApiRequestError } from "./errors";

const TIMEOUT_MS = 20_000;

export type RequestOptions = {
  /** Query string; undefined values are skipped. */
  params?: Record<string, string | number | boolean | undefined>;
  /** From TanStack Query (`queryFn: ({ signal }) => …`): cancels what nobody needs anymore. */
  signal?: AbortSignal;
  /** For the calls known to be slow; 20 s otherwise. */
  timeoutMs?: number;
};

async function request<T>(
  method: string,
  path: string,
  body: unknown,
  { params, signal, timeoutMs = TIMEOUT_MS }: RequestOptions = {},
): Promise<T> {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value !== undefined) query.set(key, String(value));
  }
  const url = `${API_URL}${path}${query.size > 0 ? `?${query}` : ""}`;
  const timeout = AbortSignal.timeout(timeoutMs);

  let res: Response;
  try {
    res = await fetch(url, {
      method,
      // The session is an httpOnly cookie: every call carries it, cross-origin included.
      credentials: "include",
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      // Content-type only with a body: Fastify rejects an empty body declared as JSON.
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (error) {
    // Cancelled by the caller (TanStack Query ignores it): not an API error.
    if (signal?.aborted) throw error;
    throw new ApiRequestError(0, timeout.aborted ? "REQUEST_TIMEOUT" : "NETWORK_ERROR");
  }

  if (!res.ok) throw await toApiRequestError(res);
  if (res.status === 204) return undefined as T;
  try {
    return (await res.json()) as T;
  } catch {
    throw new ApiRequestError(res.status, "INVALID_RESPONSE");
  }
}

/**
 * HTTP calls to the Khoom API. Response types come from @khoom/model and are not checked here at
 * runtime: the API validates them against the same schemas.
 */
export const http = {
  get: <T>(path: string, options?: RequestOptions) => request<T>("GET", path, undefined, options),
  post: <T>(path: string, body?: unknown, options?: RequestOptions) =>
    request<T>("POST", path, body, options),
  patch: <T>(path: string, body?: unknown, options?: RequestOptions) =>
    request<T>("PATCH", path, body, options),
  delete: <T>(path: string, body?: unknown, options?: RequestOptions) =>
    request<T>("DELETE", path, body, options),
};
