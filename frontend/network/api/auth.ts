import type { Chain, Challenge, ChallengeRequest, SessionUser, SignedProof } from "@khoom/model";
import type { Chain as WalletChain, SignedProof as WalletProof } from "@/lib/wallets";
import { http } from "../http";

const BASE = "/api/auth";

/**
 * The wallet layer names chains after the ecosystems a browser wallet belongs to; the API
 * and the chain itself use the names of the signer types. This is the one place the two
 * meet (`frontend/AGENTS.md`: the mapping lives at the network edge).
 */
const API_CHAIN: Record<WalletChain, Chain> = {
  cardano: "cardano",
  evm: "ethereum",
  btc: "bitcoin",
};

/** The proof as the API expects it: the same signature, under the chain's API name. */
function toApiProof(proof: WalletProof): SignedProof {
  switch (proof.chain) {
    case "cardano":
      return { chain: "cardano", signature: proof.signature, key: proof.key };
    case "evm":
      return { chain: "ethereum", signature: proof.signature };
    case "btc":
      return { chain: "bitcoin", signature: proof.signature };
  }
}

// Wallet sign-in (backend/src/routes/auth.ts). `challenge` and `verify` need no session;
// `me`, `link` and `logout` ride on the session cookie.
export const authApi = {
  /** The message to hand to the wallet. The dApp never composes it itself. */
  challenge: (wallet: { chain: WalletChain; address: string }) => {
    const body: ChallengeRequest = { chain: API_CHAIN[wallet.chain], address: wallet.address };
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
