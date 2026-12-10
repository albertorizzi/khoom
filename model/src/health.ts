// Liveness of the API.
//   GET /api/health → Health
import { type Static, Type } from "typebox";
import { Network } from "./common.ts";

export const Health = Type.Object({
  ok: Type.Boolean(),
  /** Network the API is configured for; the dApp warns when it is not its own. */
  network: Network,
});
export type Health = Static<typeof Health>;
