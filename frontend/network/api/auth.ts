import type { Challenge, ChallengeRequest, SessionUser } from "@khoom/model";
import type { Chain as WalletChain, SignedProof as WalletProof } from "@/lib/wallets";
import { http } from "../http";
import { toApiChain, toApiProof } from "./chains";

const BASE = "/api/auth";

// Wallet sign-in (backend/src/routes/auth.ts). `challenge` and `verify` need no session;
// `me`, `link` and `logout` ride on the session cookie.
export const authApi = {
  /** The message to hand to the wallet. The dApp never composes it itself. */
  challenge: (wallet: { chain: WalletChain; address: string }) => {
    const body: ChallengeRequest = { chain: toApiChain(wallet.chain), address: wallet.address };
    return http.post<Challenge>(`${BASE}/challenge`, body);
  },

  /** Proves the key and opens the session. */
  verify: (challengeId: string, proof: WalletProof) =>
    http.post<SessionUser>(`${BASE}/verify`, { challengeId, proof: toApiProof(proof) }),

  /** Adds a second wallet to the user already signed in. */
  link: (challengeId: string, proof: WalletProof) =>
    http.post<SessionUser>(`${BASE}/link`, { challengeId, proof: toApiProof(proof) }),

  /** Who the cookie belongs to. 401 when there is no session: that is the signed-out state. */
  me: (signal?: AbortSignal) => http.get<SessionUser>(`${BASE}/me`, { signal }),

  logout: () => http.post<void>(`${BASE}/logout`),
};
